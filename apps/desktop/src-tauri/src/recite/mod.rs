//! Reciting from memory: the mic, heard by a Whisper model tuned to the Quran, all on
//! this computer. The page asks to start and stop; this side tells it what was heard,
//! a window at a time (`recite-heard`, words the model is unsure of marked "؟"), what is being said before the window ends
//! (`recite-hearing`), how loud the mic is (`recite-level`), and when
//! it has heard the last of it (`recite-ended`). The page compares what was heard with
//! the Mushaf.

pub mod chime;
pub mod model;
pub mod segment;
pub mod takes;

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState};

use takes::Take;
use segment::{halves, level, to_mono, Resampler, Segmenter, Window, RATE};

/// A segment the model thinks more likely silence than speech is left out.
const NO_SPEECH: f32 = 0.6;
/// Below this, what the model wrote is more likely made up out of noise than heard: on
/// a reciter's recordings, noise came out at 0.3 to 0.5 and recitation at 0.8 or more.
const MIN_CONFIDENCE: f32 = 0.6;
/// Below this, the model is not sure of a word: on a reciter's recordings, most words it
/// heard wrong came out below it, and most it heard right above. Such a word is sent
/// marked with `UNSURE` after it, and the page does not count it a mistake.
const SURE: f32 = 0.8;
const UNSURE: char = '؟';
/// Where a window was cut without a pause: after what was heard of it, and before what was
/// heard of the next, which begins with the end of it, heard again.
const CUT: char = '…';
/// How often the mic's level is told: 16 kHz samples.
const LEVEL_EVERY: usize = RATE as usize / 12;
/// How often what is being said is heard early, before the pause that ends it: three
/// times in two seconds, so words show soon after they are said.
const EARLY_EVERY: usize = RATE as usize * 3 / 4;
/// On a slow device, the least wait from one early hearing to the next, in times what the
/// last one took: the rest between them keeps a phone from growing hot, and slower yet.
const REST: f32 = 1.4;
/// Fewer words a second than this, in a window of `FEW_WORDS_SECONDS` or more, and the
/// model has likely left out a part of it: it can write only the last ayah of two said
/// without a pause. A slow reciter says a word a second or more.
const FEW_WORDS_A_SECOND: f32 = 0.6;
const FEW_WORDS_SECONDS: f32 = 4.0;

/// On a phone's processor, the length the model hears, in its frames of 20 ms: made to hear
/// 30 s, it takes as long over 5 s as over 30, and this holds the longest window (12 s)
/// with 3 s to spare; with much less to spare it leaves words out. The encoder downloaded
/// for a phone (`model::ENCODER`) is made for this length and no other.
const PHONE_FRAMES: i32 = 768;
/// An iPhone has two fast cores; the slow ones only hold them up.
#[cfg(not(target_os = "android"))]
fn phone_threads() -> i32 {
    2
}

/// How many of an Android phone's cores are fast ones, as its kernel rates them.
#[cfg(target_os = "android")]
fn phone_threads() -> i32 {
    let cores = std::thread::available_parallelism().map_or(1, |cores| cores.get());
    let ratings: Vec<u32> = (0..cores)
        .filter_map(|core| std::fs::read_to_string(format!("/sys/devices/system/cpu/cpu{core}/cpu_capacity")).ok())
        .filter_map(|rating| rating.trim().parse().ok())
        .collect();
    fast_among(&ratings)
}

/// The cores at least half as capable as the best: two at the least, as every phone has,
/// and four at the most, beyond which more gain little.
#[cfg(any(target_os = "android", test))]
fn fast_among(ratings: &[u32]) -> i32 {
    let best = ratings.iter().copied().max().unwrap_or(0);
    ratings.iter().filter(|&&rating| rating * 2 >= best).count().clamp(2, 4) as i32
}

/// The speech model, loaded.
struct Model {
    /// What it hears with: made once, as making it loads the phone's encoder.
    state: Mutex<WhisperState>,
    /// On the processor of a phone, where hearing must be made cheap to keep up.
    is_frugal: bool,
}

#[derive(Default)]
pub struct Recite {
    model: Mutex<Option<Arc<Model>>>,
    /// The recital going on: its number, and how to stop its mic.
    session: Mutex<Option<(u64, Sender<()>)>>,
    sessions: AtomicU64,
    /// The app is going to the background: what is not heard yet stays unheard.
    leaving: AtomicBool,
}

/// Whether the GPU can run the model. The iOS simulator's lacks what whisper.cpp asks of
/// it, and so does an iPhone 11's; on Android it is built without one.
fn has_gpu() -> bool {
    #[cfg(all(target_os = "ios", not(target_abi = "sim")))]
    return crate::phone::gpu_can_hear();
    #[cfg(not(all(target_os = "ios", not(target_abi = "sim"))))]
    cfg!(desktop)
}

impl Model {
    fn load(path: impl AsRef<std::path::Path>) -> Result<Self, String> {
        let has_gpu = has_gpu();
        #[cfg(target_os = "ios")]
        crate::phone::keep_core_ml_on_the_processor();
        let mut parameters = WhisperContextParameters::default();
        parameters.use_gpu(parameters.use_gpu && has_gpu);
        // The encoder beside it, if there is one, is loaded with the state.
        let state = WhisperContext::new_with_params(path.as_ref(), parameters)
            .and_then(|context| context.create_state())
            .map_err(|error| format!("the speech model would not load: {error}"))?;
        // `MUSHAF_RECITE_FRUGAL` hears on a computer as a phone does, to test it there.
        let is_frugal = (cfg!(mobile) && !has_gpu) || std::env::var_os("MUSHAF_RECITE_FRUGAL").is_some();
        Ok(Self { state: Mutex::new(state), is_frugal })
    }
}

fn load_model<R: Runtime>(app: &AppHandle<R>, recite: &Recite) -> Result<Arc<Model>, String> {
    let mut model = recite.model.lock().map_err(|error| error.to_string())?;
    if let Some(loaded) = model.as_ref() {
        return Ok(loaded.clone());
    }
    if !model::is_ready(app) {
        return Err("the speech model is not downloaded".into());
    }
    let path = model::path(app)?;
    whisper_rs::install_logging_hooks();
    let loaded = Arc::new(Model::load(&path)?);
    *model = Some(loaded.clone());
    Ok(loaded)
}

/// Opens the default mic on its own thread, which keeps the stream until told to stop
/// (or `stop` is dropped). Sound goes to `sound` as mono at the mic's rate.
fn open_mic(sound: Sender<Vec<f32>>, stop: Receiver<()>) -> Result<u32, String> {
    let (ready_tx, ready_rx) = mpsc::channel::<Result<u32, String>>();
    std::thread::Builder::new()
        .name("recite-mic".into())
        .spawn(move || {
            let opened = (|| {
                let device = cpal::default_host().default_input_device().ok_or("no microphone found")?;
                let config = device.default_input_config().map_err(|error| format!("the microphone would not open: {error}"))?;
                let channels = usize::from(config.channels());
                let rate = config.sample_rate();
                let format = config.sample_format();
                let on_error = |error: cpal::Error| eprintln!("microphone: {error}");
                let stream = match format {
                    cpal::SampleFormat::F32 => device.build_input_stream(
                        config.into(),
                        move |data: &[f32], _: &_| {
                            let _ = sound.send(to_mono(data, channels));
                        },
                        on_error,
                        None,
                    ),
                    cpal::SampleFormat::I16 => device.build_input_stream(
                        config.into(),
                        move |data: &[i16], _: &_| {
                            let floats: Vec<f32> = data.iter().map(|&s| f32::from(s) / 32768.0).collect();
                            let _ = sound.send(to_mono(&floats, channels));
                        },
                        on_error,
                        None,
                    ),
                    cpal::SampleFormat::I32 => device.build_input_stream(
                        config.into(),
                        move |data: &[i32], _: &_| {
                            let floats: Vec<f32> = data.iter().map(|&s| s as f32 / 2_147_483_648.0).collect();
                            let _ = sound.send(to_mono(&floats, channels));
                        },
                        on_error,
                        None,
                    ),
                    other => return Err(format!("the microphone's format ({other}) is not supported")),
                }
                .map_err(|error| format!("the microphone would not open: {error}"))?;
                stream.play().map_err(|error| format!("the microphone would not start: {error}"))?;
                Ok((stream, rate))
            })();
            match opened {
                Ok((stream, rate)) => {
                    let _ = ready_tx.send(Ok(rate));
                    // Until stopped, or the recital is gone.
                    let _ = stop.recv();
                    drop(stream);
                }
                Err(error) => {
                    let _ = ready_tx.send(Err(error));
                }
            }
        })
        .map_err(|error| error.to_string())?;
    ready_rx.recv_timeout(Duration::from_secs(10)).map_err(|_| "the microphone did not answer".to_string())?
}

/// How carefully a window is heard: quickly, for the words shown while the reciter is
/// still going, or carefully (a beam search, a few times slower and less often wrong),
/// for the window a pause has ended, which is what is graded.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Care {
    Quick,
    Careful,
}

/// A stretch of what the model wrote, with how sure it was of it.
struct Said {
    text: String,
    /// The mean probability of its words' tokens.
    confidence: f32,
    no_speech: f32,
    /// Its words, each with how sure the model was of it: its least likely token.
    words: Vec<(String, f32)>,
}

/// What the model writes for a window, stretch by stretch.
fn transcribe(model: &Model, window: &[f32], care: Care) -> Result<Vec<Said>, String> {
    let mut state = model.state.lock().map_err(|error| error.to_string())?;
    let strategy = match care {
        // A beam takes a phone twice as long, and on the recordings heard no better.
        _ if model.is_frugal => SamplingStrategy::Greedy { best_of: 1 },
        Care::Quick => SamplingStrategy::Greedy { best_of: 1 },
        Care::Careful => SamplingStrategy::BeamSearch { beam_size: 4, patience: -1.0 },
    };
    let mut params = FullParams::new(strategy);
    params.set_language(Some("ar"));
    params.set_translate(false);
    // Each window on its own: what came before would lead the model to the Mushaf's
    // next words, not the reciter's.
    params.set_no_context(true);
    params.set_no_timestamps(true);
    params.set_suppress_blank(true);
    params.set_suppress_nst(true);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    if model.is_frugal {
        params.set_n_threads(phone_threads());
        params.set_audio_ctx(PHONE_FRAMES);
    } else {
        let threads = std::thread::available_parallelism().map_or(4, |n| n.get().min(8));
        params.set_n_threads(threads as i32);
    }
    state.full(params, window).map_err(|error| error.to_string())?;
    let mut said = Vec::new();
    for segment in state.as_iter() {
        let Ok(text) = segment.to_str_lossy() else { continue };
        let (mut sum, mut count) = (0.0, 0);
        // A word's bytes come in tokens; one beginning with a space begins a word.
        let mut words: Vec<(Vec<u8>, f32)> = Vec::new();
        for i in 0..segment.n_tokens() {
            let Some(token) = segment.get_token(i) else { continue };
            // The model's own tokens ("<|ar|>", "[_BEG_]") are not words.
            if token.to_str_lossy().is_ok_and(|piece| piece.starts_with("<|") || piece.starts_with("[_")) {
                continue;
            }
            let probability = token.token_probability();
            sum += probability;
            count += 1;
            let bytes = token.to_bytes().unwrap_or_default();
            match words.last_mut() {
                Some((word, least)) if !bytes.starts_with(b" ") => {
                    word.extend_from_slice(bytes);
                    *least = least.min(probability);
                }
                _ => words.push((bytes.to_vec(), probability)),
            }
        }
        let words = words
            .into_iter()
            .map(|(bytes, least)| (String::from_utf8_lossy(&bytes).trim().to_string(), least))
            .filter(|(word, _)| !word.is_empty())
            .collect();
        said.push(Said {
            text: strip_special(&text),
            confidence: if count > 0 { sum / count as f32 } else { 0.0 },
            no_speech: segment.no_speech_probability(),
            words,
        });
    }
    Ok(said)
}

/// What the reciter said in a window, as the model wrote it: without what it made up
/// out of noise.
fn hear(model: &Model, window: &[f32], care: Care) -> Result<String, String> {
    let started = std::time::Instant::now();
    let said = transcribe(model, window, care)?;
    if cfg!(debug_assertions) {
        for said in &said {
            eprintln!(
                "recite: {} {:.1}s in {:.2}s p={:.2} ns={:.2}: {}",
                if care == Care::Quick { "so far" } else { "window" },
                window.len() as f32 / RATE as f32,
                started.elapsed().as_secs_f32(),
                said.confidence,
                said.no_speech,
                said.text
            );
        }
    }
    let text = said
        .iter()
        .filter(|said| said.no_speech <= NO_SPEECH && said.confidence >= MIN_CONFIDENCE)
        .flat_map(|said| &said.words)
        .map(|(word, sure)| if *sure < SURE { format!("{word}{UNSURE}") } else { word.clone() })
        .collect::<Vec<_>>()
        .join(" ");
    if cfg!(debug_assertions) {
        eprintln!("recite: sent: {text}");
    }
    Ok(text)
}

/// Without the model's own tokens ("<|ar|>"), should any be in the text.
fn strip_special(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("<|") {
        out.push_str(&rest[..start]);
        match rest[start..].find("|>") {
            Some(end) => rest = &rest[start + end + 2..],
            None => {
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Where the mic's sound is kept, 16 kHz f32 little-endian, when the developer asks for
/// it with `MUSHAF_RECITE_RECORD=<folder>`: to try another model on a real recital. Only
/// in a debug build: the app people use keeps nothing.
fn recording() -> Option<std::fs::File> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let folder = std::env::var_os("MUSHAF_RECITE_RECORD")?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
    let path = std::path::Path::new(&folder).join(format!("recital-{stamp}.f32"));
    eprintln!("recite: recording to {}", path.display());
    std::fs::File::create(path).ok()
}

/// What the page is told of the recital.
#[derive(Debug, Clone, PartialEq)]
enum Told {
    /// What has been said of the stretch going on, heard before its pause (`recite-hearing`).
    SoFar(String),
    /// A stretch, heard carefully at its pause (`recite-heard`); sent even when empty, as
    /// it ends what was heard of the stretch so far.
    Stretch(Stretch),
}

/// What was heard of a stretch, and when it was said: seconds from the recital's start.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
struct Stretch {
    text: String,
    from: f64,
    to: f64,
}

/// The recital heard as it comes: a window at each pause, and what has been said of the
/// one going on every second or so before it.
struct Listening {
    segmenter: Segmenter,
    since_early: usize,
    early_every: usize,
    /// The window a pause seems to be ending, and what was heard of it, while the pause is
    /// waited out: if it does end there, it is not heard again.
    ahead: Option<(Vec<f32>, String)>,
}

/// The model, as `Listening` uses it: a window to what was heard of it.
type Hear<'a> = dyn FnMut(&[f32], Care) -> Result<String, String> + 'a;

impl Listening {
    fn new() -> Self {
        Self { segmenter: Segmenter::new(), since_early: 0, early_every: EARLY_EVERY, ahead: None }
    }

    /// A window, heard carefully. Heard as too few words for how long it is, the model
    /// may have left out the first of two ayahs: its halves are heard, each on its own,
    /// and if they hold clearly more, they stand.
    fn hear_window(window: &[f32], hear: &mut Hear) -> Result<String, String> {
        let text = hear(window, Care::Careful)?;
        let seconds = window.len() as f32 / RATE as f32;
        let words = text.split_whitespace().count();
        if seconds < FEW_WORDS_SECONDS || words as f32 >= seconds * FEW_WORDS_A_SECOND {
            return Ok(text);
        }
        let Some((first, second)) = halves(window) else { return Ok(text) };
        let both = [hear(first, Care::Careful)?, hear(second, Care::Careful)?].join(" ").trim().to_string();
        let more = both.split_whitespace().count();
        Ok(if more * 2 >= words * 3 + 2 { both } else { text })
    }

    /// A window that has ended: as heard ahead, if it is that one, or heard now.
    fn hear_ended(&mut self, window: &[f32], hear: &mut Hear) -> Result<String, String> {
        match self.ahead.take() {
            Some((ahead, text)) if ahead == window => Ok(text),
            _ => Self::hear_window(window, hear),
        }
    }

    /// What was heard, told with whether its window begins with the end of the last.
    fn told(is_cut: bool, text: String) -> String {
        if is_cut { format!("{CUT} {text}") } else { text }
    }

    fn stretch(&mut self, window: &Window, hear: &mut Hear) -> Result<Told, String> {
        let seconds = |samples: usize| samples as f64 / f64::from(RATE);
        let mut text = self.hear_ended(&window.sound, hear)?;
        if window.is_short && !text.is_empty() {
            text = format!("{text} {CUT}");
        }
        let text = Self::told(window.is_cut, text);
        Ok(Told::Stretch(Stretch { text, from: seconds(window.at), to: seconds(window.at + window.sound.len()) }))
    }

    /// 16 kHz sound in; what to tell the page out.
    fn push(&mut self, samples: &[f32], hear: &mut Hear) -> Result<Vec<Told>, String> {
        self.since_early += samples.len();
        let windows = self.segmenter.push(samples);
        let mut told = Vec::new();
        if !windows.is_empty() {
            for window in windows {
                told.push(self.stretch(&window, hear)?);
            }
            // What was said since is heard at once: hearing the stretch held it up already.
            self.since_early = self.early_every;
        } else if let Some(window) = self.segmenter.hushed() {
            if self.ahead.as_ref().is_none_or(|(ahead, _)| ahead != window) {
                let window = window.to_vec();
                let text = Self::hear_window(&window, hear)?;
                told.push(Told::SoFar(Self::told(self.segmenter.is_cut(), text.clone())));
                self.ahead = Some((window, text));
                self.since_early = 0;
            }
        } else if self.since_early >= self.early_every {
            if let Some(so_far) = self.segmenter.current() {
                self.since_early = 0;
                let started = std::time::Instant::now();
                told.push(Told::SoFar(Self::told(self.segmenter.is_cut(), hear(so_far, Care::Quick)?)));
                // Where hearing takes a good part of the wait, less often: a phone rests between.
                let took = started.elapsed().as_secs_f32() * RATE as f32;
                self.early_every = EARLY_EVERY.max((took * REST) as usize);
            }
        }
        Ok(told)
    }

    /// The reciter has stopped: what is left, heard.
    fn finish(&mut self, hear: &mut Hear) -> Result<Vec<Told>, String> {
        Ok(match self.segmenter.finish() {
            Some(window) => vec![self.stretch(&window, hear)?],
            None => Vec::new(),
        })
    }
}

/// Hears the recital: sound in, until the mic is gone, what was heard out to the page.
///
/// The mic is open before the model is loaded, which takes seconds the first time: what is
/// said meanwhile is kept, and heard once it is.
fn listen<R: Runtime>(app: AppHandle<R>, loading: Receiver<Result<Arc<Model>, String>>, sound: Receiver<Vec<f32>>, rate: u32, id: u64, mut take: Option<Take>) {
    let mut resampler = Resampler::new(rate);
    let mut listening = Listening::new();
    let mut resampled = Vec::new();
    let mut meter = Vec::with_capacity(LEVEL_EVERY);
    let mut failure = None;
    let mut recording = recording();
    let mut model: Option<Arc<Model>> = None;
    let mut unheard: Vec<f32> = Vec::new();
    let recite = app.state::<Recite>();
    let is_leaving = || recite.leaving.load(Ordering::SeqCst);
    // Its sound goes after what an earlier recital of it has: so are its moments told.
    let before = take.as_ref().map_or(0.0, |take| take.before as f64 / f64::from(RATE));
    let tell = |told: Vec<Told>| {
        for told in told {
            let _ = match told {
                Told::SoFar(text) => app.emit("recite-hearing", text),
                Told::Stretch(Stretch { text, from, to }) => app.emit("recite-heard", Stretch { text, from: from + before, to: to + before }),
            };
        }
    };
    for mut samples in sound.iter() {
        // What came in while the last window was heard, all at once: hearing it bit by bit
        // would hear early what the reciter has long gone past, and fall further behind.
        samples.extend(sound.try_iter().flatten());
        resampled.clear();
        resampler.push(&samples, &mut resampled);
        if let Some(file) = recording.as_mut() {
            use std::io::Write;
            let bytes: Vec<u8> = resampled.iter().flat_map(|sample| sample.to_le_bytes()).collect();
            if file.write_all(&bytes).is_err() {
                recording = None;
            }
        }
        // No more room, say: the recital goes on, heard and not kept.
        if take.as_mut().is_some_and(|take| take.write(&resampled).is_err()) {
            take = None;
        }
        for chunk in resampled.chunks(LEVEL_EVERY) {
            meter.extend_from_slice(chunk);
            if meter.len() >= LEVEL_EVERY {
                let _ = app.emit("recite-level", level(&meter));
                meter.clear();
            }
        }
        if is_leaving() {
            break;
        }
        unheard.extend_from_slice(&resampled);
        if model.is_none() {
            match loading.try_recv() {
                Ok(Ok(loaded)) => model = Some(loaded),
                Ok(Err(error)) => {
                    failure = Some(error);
                    break;
                }
                Err(_) => continue,
            }
        }
        let Some(model) = &model else { continue };
        match listening.push(&std::mem::take(&mut unheard), &mut |window: &[f32], care: Care| hear(model, window, care)) {
            Ok(told) => tell(told),
            Err(error) => {
                failure = Some(error);
                break;
            }
        }
        if is_leaving() {
            break;
        }
    }
    // Finished before the model was there: it is waited for, and what was said is heard.
    if model.is_none() && failure.is_none() && !is_leaving() {
        match loading.recv() {
            Ok(Ok(loaded)) => model = Some(loaded),
            Ok(Err(error)) => failure = Some(error),
            Err(error) => failure = Some(error.to_string()),
        }
    }
    if is_leaving() {
        // iOS refuses the GPU to an app in the background: that is no fault to report.
        failure = None;
    } else if let (None, Some(model)) = (&failure, &model) {
        let mut hear = |window: &[f32], care: Care| hear(model, window, care);
        let told = listening.push(&unheard, &mut hear).and_then(|mut told| {
            told.extend(listening.finish(&mut hear)?);
            Ok(told)
        });
        match told {
            Ok(told) => tell(told),
            Err(error) => failure = Some(error),
        }
    }
    // Whole before the page is told it is over, and asks for it.
    if let Some(take) = take {
        let _ = take.finish();
    }
    if let Ok(mut session) = recite.session.lock() {
        if session.as_ref().is_some_and(|(current, _)| *current == id) {
            *session = None;
        }
    };
    let _ = app.emit("recite-ended", failure);
    #[cfg(mobile)]
    {
        crate::phone::keep_awake(&app, false);
        // The last mistake's chime may still be sounding; and another recital may begin.
        std::thread::sleep(Duration::from_secs(1));
        if recite.session.lock().is_ok_and(|session| session.is_none()) {
            crate::phone::close_audio(&app);
        }
    }
}

/// Loads the model ahead of a recital, as its panel opens: the first words then show at once.
#[tauri::command]
pub async fn recite_warm<R: Runtime>(app: AppHandle<R>) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = load_model(&app, &app.state::<Recite>()) {
            eprintln!("recite: not ready ahead: {error}");
        }
    })
    .await;
}

/// Starts hearing the reciter: opens the mic, and loads the model (once) meanwhile. With `keep`, the
/// sound is kept too, in a recital of its own or at the end of `into`: gives back which.
#[tauri::command]
pub async fn recite_start<R: Runtime>(app: AppHandle<R>, keep: bool, into: Option<String>) -> Result<Option<String>, String> {
    let handle = app.clone();
    app.state::<Recite>().leaving.store(false, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || {
        let recite = handle.state::<Recite>();
        if recite.session.lock().map_err(|error| error.to_string())?.is_some() {
            return Err("already listening".to_string());
        }
        #[cfg(mobile)]
        crate::phone::can_hear()?;
        #[cfg(mobile)]
        crate::phone::ask_for_mic(&handle)?;
        if !model::is_ready(&handle) {
            return Err("the speech model is not downloaded".to_string());
        }
        // The app may be left while the mic is asked for: none opens behind it.
        let has_left = || recite.leaving.load(Ordering::SeqCst);
        if has_left() {
            return Err("the app was left before the mic opened".to_string());
        }
        #[cfg(mobile)]
        crate::phone::open_audio(&handle)?;
        let (sound_tx, sound_rx) = mpsc::channel();
        let (stop_tx, stop_rx) = mpsc::channel();
        let rate = open_mic(sound_tx, stop_rx)?;
        // Once the mic is open: before, there may be nothing to keep. One that can't be kept is still heard.
        let take = keep.then(|| takes::folder(&handle).and_then(|folder| Take::open(&folder, into.as_deref()))).and_then(|take| {
            take.inspect_err(|error| eprintln!("recite: not kept: {error}")).ok()
        });
        let kept_in = take.as_ref().map(|take| take.id.clone());
        let id = recite.sessions.fetch_add(1, Ordering::SeqCst) + 1;
        *recite.session.lock().map_err(|error| error.to_string())? = Some((id, stop_tx));
        // Left before there was a session to stop: `recite_leave` marked it, and found none.
        if has_left() {
            recite_stop(handle.state::<Recite>());
        }
        let (loaded_tx, loading) = mpsc::channel();
        let loader = handle.clone();
        std::thread::Builder::new()
            .name("recite-load".into())
            .spawn(move || loaded_tx.send(load_model(&loader, &loader.state::<Recite>())))
            .map_err(|error| error.to_string())?;
        let worker = handle.clone();
        std::thread::Builder::new()
            .name("recite-hear".into())
            .spawn(move || listen(worker, loading, sound_rx, rate, id, take))
            .map_err(|error| error.to_string())?;
        #[cfg(mobile)]
        crate::phone::keep_awake(&handle, true);
        Ok(kept_in)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Closes the mic. What was said last is still heard: `recite-ended` follows it.
#[tauri::command]
pub fn recite_stop(recite: State<'_, Recite>) {
    if let Ok(session) = recite.session.lock() {
        if let Some((_, stop)) = session.as_ref() {
            let _ = stop.send(());
        }
    }
}

/// Closes the mic as the app goes to the background, where a phone stops it: what was
/// said last is not heard, and `recite-ended` follows at once.
#[tauri::command]
pub fn recite_leave(recite: State<'_, Recite>) {
    recite.leaving.store(true, Ordering::SeqCst);
    recite_stop(recite);
}

/// Before the app quits: the mic closed and the model let go. whisper.cpp's Metal
/// backend aborts the process if a model is still loaded when it shuts down.
pub fn shut_down<R: Runtime>(app: &AppHandle<R>) {
    let recite = app.state::<Recite>();
    if let Ok(mut session) = recite.session.lock() {
        if let Some((_, stop)) = session.take() {
            let _ = stop.send(());
        }
    }
    let Some(mut model) = recite.model.lock().ok().and_then(|mut model| model.take()) else {
        return;
    };
    // The hearing thread holds it too until it has heard the last window.
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    loop {
        match Arc::try_unwrap(model) {
            Ok(model) => {
                drop(model);
                return;
            }
            Err(shared) if std::time::Instant::now() < deadline => {
                model = shared;
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => return,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{segment, strip_special, Care, Listening, Stretch, Told, PHONE_FRAMES, RATE};

    #[test]
    fn a_phone_s_model_holds_the_longest_window() {
        let longest = segment::MAX_FRAMES * segment::FRAME;
        let held = PHONE_FRAMES as usize * RATE as usize / 50;
        assert!(held >= longest + 3 * RATE as usize);
    }

    #[test]
    fn only_a_phone_s_fast_cores_hear() {
        // One best, three nearly as good, four slow; then two fast and six slow.
        assert_eq!(super::fast_among(&[325, 325, 325, 325, 828, 828, 828, 1024]), 4);
        assert_eq!(super::fast_among(&[400, 400, 400, 400, 400, 400, 1024, 1024]), 2);
        // All alike, or a kernel that does not say.
        assert_eq!(super::fast_among(&[1024; 8]), 4);
        assert_eq!(super::fast_among(&[]), 2);
    }

    /// A voice, and a room's quiet, as `Listening` takes them.
    fn sound(seconds: f32, loud: f32) -> Vec<f32> {
        (0..(seconds * RATE as f32) as usize).map(|i| loud * (i as f32 * 0.07).sin()).collect()
    }

    #[test]
    fn a_window_heard_while_its_pause_is_waited_out_is_not_heard_again() {
        let mut careful = 0;
        let mut hear = |_: &[f32], care: Care| {
            careful += usize::from(care == Care::Careful);
            Ok("تبارك الذي".to_string())
        };
        let mut listening = Listening::new();
        let mut told = Vec::new();
        for part in [sound(1.0, 0.0005), sound(2.0, 0.2), sound(1.0, 0.0005)] {
            // As the mic gives it: a tenth of a second at a time.
            for chunk in part.chunks(RATE as usize / 10) {
                told.extend(listening.push(chunk, &mut hear).unwrap());
            }
        }
        let Some(Told::Stretch(Stretch { text, from, to })) = told.last() else { panic!("no stretch") };
        assert_eq!(text, "تبارك الذي");
        // Said from the first second to the third, with a little quiet about it.
        assert!((0.5..=1.0).contains(from) && (3.0..=3.5).contains(to), "{from} {to}");
        assert_eq!(told.iter().filter(|told| matches!(told, Told::Stretch(_))).count(), 1);
        assert_eq!(careful, 1);
    }

    #[test]
    fn a_breath_heard_as_a_pause_does_not_stand_for_what_follows_it() {
        let mut lengths = Vec::new();
        let mut hear = |window: &[f32], care: Care| {
            if care == Care::Careful {
                lengths.push(window.len());
            }
            Ok("كلمة كلمة كلمة كلمة كلمة".to_string())
        };
        let mut listening = Listening::new();
        for part in [sound(1.0, 0.0005), sound(2.0, 0.2), sound(0.35, 0.0005), sound(2.0, 0.2), sound(1.0, 0.0005)] {
            for chunk in part.chunks(RATE as usize / 10) {
                listening.push(chunk, &mut hear).unwrap();
            }
        }
        // Heard at the breath, and all of it again at the pause.
        assert_eq!(lengths.len(), 2);
        assert!(lengths[1] > lengths[0] + 2 * RATE as usize);
    }

    #[test]
    fn what_is_said_after_a_long_stretch_is_cut_is_heard_at_once() {
        let mut hear = |_: &[f32], _: Care| Ok("كلمة كلمة كلمة كلمة كلمة كلمة كلمة كلمة".to_string());
        let mut listening = Listening::new();
        // Even on a phone that had come to wait long between two hearings.
        listening.early_every = 2 * RATE as usize;
        let mut after = None;
        for chunk in [sound(1.0, 0.0005), sound(14.0, 0.2)].concat().chunks(RATE as usize / 10) {
            for told in listening.push(chunk, &mut hear).unwrap() {
                match told {
                    Told::Stretch(_) => after = Some(0),
                    Told::SoFar(_) if after.is_some() => {
                        assert_eq!(after, Some(1));
                        return;
                    }
                    Told::SoFar(_) => listening.early_every = 2 * RATE as usize,
                }
            }
            after = after.map(|chunks| chunks + 1);
        }
        panic!("never cut, or never heard after");
    }

    #[test]
    fn the_model_s_own_tokens_are_not_heard_words() {
        assert_eq!(strip_special(" <|ar|><|transcribe|>تبارك  الذي <|endoftext|>"), "تبارك الذي");
        assert_eq!(strip_special("بيده <|broken"), "بيده");
    }
}

/// The whole way, on a real recital: `MUSHAF_RECITE_MODEL` the model, `RECITE_PCM` raw
/// 16 kHz mono f32 (`ffmpeg -i in.mp3 -ac 1 -ar 16000 -f f32le out.pcm`).
#[cfg(test)]
mod recital {
    use super::*;

    /// The app's hearing, run on a recording as the mic would give it: each thing the page
    /// is told, with when it would be told it, as JSON lines in `RECITE_EVENTS`. The
    /// model's time counts, as in the app, where hearing holds up what comes after.
    #[test]
    #[ignore = "needs MUSHAF_RECITE_MODEL, RECITE_PCM and RECITE_EVENTS"]
    fn hears_a_recording_as_the_app_does() {
        let model = std::env::var("MUSHAF_RECITE_MODEL").expect("MUSHAF_RECITE_MODEL");
        let pcm = std::fs::read(std::env::var("RECITE_PCM").expect("RECITE_PCM")).expect("the recording");
        let samples: Vec<f32> = pcm.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
        let model = Model::load(&model).expect("the model");
        let mut listening = Listening::new();
        // When the hearing thread is free again, and how much sound it has had: seconds.
        let mut clock = 0.0f32;
        let mut fed = 0.0f32;
        let mut lines = Vec::new();
        let dump = std::env::var_os("RECITE_DUMP");
        let mut dumped = 0;
        let takes = std::env::var("RECITE_TAKES").ok().and_then(|takes| {
            let (least, each) = takes.split_once(',')?;
            Some((least.parse::<f32>().ok()?, each.parse::<f32>().ok()?))
        });
        let mut hear = |window: &[f32], care: Care| {
            // With RECITE_DUMP, each window heard carefully, to hear again on its own.
            if let (Some(dir), Care::Careful) = (&dump, care) {
                dumped += 1;
                let bytes: Vec<u8> = window.iter().flat_map(|sample| sample.to_le_bytes()).collect();
                std::fs::write(std::path::Path::new(dir).join(format!("{dumped}.f32")), bytes).expect("dumped");
            }
            let started = std::time::Instant::now();
            let heard = hear(&model, window, care);
            // With RECITE_TAKES (seconds, and seconds more for each of the window's), as long
            // as a phone takes over it.
            if let Some((least, each)) = takes {
                let whole = Duration::from_secs_f32(least + each * window.len() as f32 / RATE as f32);
                std::thread::sleep(whole.saturating_sub(started.elapsed()));
            }
            heard
        };
        let timed = |hear: &mut Hear, push: &mut dyn FnMut(&mut Hear) -> Result<Vec<Told>, String>, fed: f32, clock: &mut f32| {
            let started = std::time::Instant::now();
            let told = push(hear).expect("heard");
            *clock = clock.max(fed) + started.elapsed().as_secs_f32();
            told
        };
        let mut write = |told: Vec<Told>, at: f32, fed: f32| {
            for told in told {
                let (kind, text, from, to) = match told {
                    Told::SoFar(text) => ("so far", text, 0.0, 0.0),
                    Told::Stretch(Stretch { text, from, to }) => ("window", text, from, to),
                };
                lines.push(format!(
                    "{{\"at\":{at:.2},\"fed\":{fed:.2},\"kind\":\"{kind}\",\"from\":{from:.2},\"to\":{to:.2},\"text\":\"{}\"}}",
                    text.replace('"', "")
                ));
            }
        };
        for chunk in samples.chunks(RATE as usize / 10) {
            fed += chunk.len() as f32 / RATE as f32;
            let told = timed(&mut hear, &mut |hear| listening.push(chunk, hear), fed, &mut clock);
            write(told, clock, fed);
        }
        let told = timed(&mut hear, &mut |hear| listening.finish(hear), fed, &mut clock);
        write(told, clock, fed);
        std::fs::write(std::env::var("RECITE_EVENTS").expect("RECITE_EVENTS"), lines.join("\n") + "\n").expect("written");
    }

    #[test]
    #[ignore = "needs the model and a recording"]
    fn hears_a_recording_window_by_window() {
        let model = std::env::var("MUSHAF_RECITE_MODEL").expect("MUSHAF_RECITE_MODEL");
        let pcm = std::fs::read(std::env::var("RECITE_PCM").expect("RECITE_PCM")).expect("the recording");
        let samples: Vec<f32> = pcm.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
        whisper_rs::install_logging_hooks();
        let model = Model::load(&model).expect("the model");
        let mut segmenter = Segmenter::new();
        let mut windows = Vec::new();
        // As the mic gives it: a tenth of a second at a time.
        for chunk in samples.chunks(1600) {
            windows.extend(segmenter.push(chunk));
        }
        windows.extend(segmenter.finish());
        // With WHOLE, the recording is one window, as the app cut it (from RECITE_DUMP).
        if std::env::var_os("WHOLE").is_some() {
            windows = vec![Window { sound: samples.clone(), is_cut: false, is_short: false, at: 0 }];
        }
        for window in &windows {
            println!("sent: {}", hear(&model, &window.sound, Care::Careful).expect("heard"));
            for care in [Care::Quick, Care::Careful] {
                let started = std::time::Instant::now();
                let said = transcribe(&model, &window.sound, care).expect("heard");
                let took = started.elapsed().as_secs_f32();
                if said.is_empty() {
                    println!("{:5.1}s {care:7} in {took:4.2}s  (nothing)", window.sound.len() as f32 / RATE as f32, care = if care == Care::Quick { "quick" } else { "careful" });
                }
                for said in said {
                    let kind = if care == Care::Quick { "quick" } else { "careful" };
                    if care == Care::Careful && std::env::var_os("WORDS").is_some() {
                        let words: Vec<String> = said.words.iter().map(|(word, p)| format!("{word}({p:.2})")).collect();
                        println!("words: {}", words.join(" "));
                    }
                    println!(
                        "{:5.1}s {kind:7} in {took:4.2}s  p={:.2} ns={:.2}: {}",
                        window.sound.len() as f32 / RATE as f32,
                        said.confidence,
                        said.no_speech,
                        said.text
                    );
                }
            }
        }
        assert!(!windows.is_empty());
    }
}

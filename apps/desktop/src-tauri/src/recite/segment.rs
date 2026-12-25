//! The mic's sound, cut into windows for the speech model: 16 kHz mono, each window
//! ending where the reciter pauses (after an ayah, mostly), never longer than the
//! model hears at once. Cutting mid-word makes the model mishear both halves.

/// What the speech model takes.
pub const RATE: u32 = 16_000;

/// 30 ms.
pub(super) const FRAME: usize = 480;
/// A pause this long, after enough speech, ends a window.
const PAUSE_FRAMES: usize = 15;
/// A pause this long most likely goes on to end the window: time to begin hearing it.
const HUSH_FRAMES: usize = 8;
/// Speech a window must hold before a pause ends it, and to be worth hearing at all.
const MIN_SPEECH_FRAMES: usize = 20;
const LAST_SPEECH_FRAMES: usize = 8;
/// A window without a pause is cut at 12 s. The model hears up to 30 s, but it learnt
/// on single ayahs, and on a longer stretch it leaves out whole phrases.
pub(super) const MAX_FRAMES: usize = 400;
/// Where to cut a long window: its quietest moment in this last stretch, a gap between
/// words more likely than not.
const CUT_SEARCH_FRAMES: usize = 167;
/// The moment: this many frames, so a cut falls in a gap, not in a word's quiet letter.
const CUT_FRAMES: usize = 8;
/// Heard again at the start of the next window, when a window is cut without a pause:
/// a word the cut falls in is whole in one of the two.
const OVERLAP_FRAMES: usize = 33;
/// Silence kept either side of the speech.
const MARGIN_FRAMES: usize = 7;
/// Quieter than this is silence, however quiet the room (about -48 dBFS).
const MIN_SPEECH_RMS: f32 = 0.004;
/// How fast the room's quiet is let rise, a frame at a time: twice as loud in about
/// 30 s. It falls at once to a quieter frame. A reciter at a measured pace, drawing out
/// the long vowels, can go 20 s with no gap quieter than speech: a quiet taken from the
/// last few seconds then rises to the voice itself, and the recital is taken for silence.
const FLOOR_RISE: f32 = 1.000_693;
/// No louder than this (about -42 dBFS) is the room taken to be at first: a reciter already
/// speaking as the mic opens is not the room.
const FIRST_FLOOR: f32 = 0.008;
/// Until the first words are found, this much is kept (12 s): once a gap between words tells
/// how quiet the room is, what was said before it is found in what is kept.
const START_FRAMES: usize = 400;
/// No quieter than this is the room taken to be: digital silence is not a floor.
const MIN_FLOOR: f32 = 1e-5;

/// Mono at the mic's rate to mono at 16 kHz: each output sample the mean of the input
/// samples it stands for, which keeps what is above 8 kHz from folding into speech.
pub struct Resampler {
    step: f64,
    at: f64,
    sum: f32,
    count: u32,
}

impl Resampler {
    pub fn new(from: u32) -> Self {
        Self { step: f64::from(RATE) / f64::from(from.max(1)), at: 0.0, sum: 0.0, count: 0 }
    }

    pub fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        for &sample in input {
            self.sum += sample;
            self.count += 1;
            self.at += self.step;
            while self.at >= 1.0 {
                self.at -= 1.0;
                out.push(self.sum / self.count as f32);
                // When upsampling, one input sample stands for several outputs.
                if self.at < 1.0 {
                    self.sum = 0.0;
                    self.count = 0;
                }
            }
        }
    }
}

/// The interleaved channels of a mic, as one.
pub fn to_mono(input: &[f32], channels: usize) -> Vec<f32> {
    if channels <= 1 {
        return input.to_vec();
    }
    input
        .chunks(channels)
        .map(|frame| frame.iter().sum::<f32>() / frame.len() as f32)
        .collect()
}

/// A window in two, at its quietest moment in the middle half: a gap between words more
/// likely than not. None for one too short to cut.
pub fn halves(window: &[f32]) -> Option<(&[f32], &[f32])> {
    let loudness: Vec<f32> = window.chunks(FRAME).map(rms).collect();
    if loudness.len() < CUT_FRAMES * 4 {
        return None;
    }
    let moment = |at: usize| loudness[at..at + CUT_FRAMES].iter().sum::<f32>();
    let quietest = (loudness.len() / 4..=loudness.len() * 3 / 4 - CUT_FRAMES).min_by(|&a, &b| moment(a).total_cmp(&moment(b)))?;
    Some(window.split_at((quietest + CUT_FRAMES / 2) * FRAME))
}

fn rms(frame: &[f32]) -> f32 {
    (frame.iter().map(|s| s * s).sum::<f32>() / frame.len().max(1) as f32).sqrt()
}

/// A loudness from 0 to 1 for a meter: -60 dBFS and below is 0, -10 and above is 1.
pub fn level(samples: &[f32]) -> f32 {
    let db = 20.0 * rms(samples).max(1e-6).log10();
    ((db + 60.0) / 50.0).clamp(0.0, 1.0)
}

/// Sound in, windows to hear out.
pub struct Segmenter {
    /// The window being gathered, whole frames.
    buffer: Vec<f32>,
    /// Loudness of each frame in `buffer`.
    loudness: Vec<f32>,
    /// Samples not yet a whole frame.
    pending: Vec<f32>,
    speech_frames: usize,
    quiet_frames: usize,
    /// The room's quiet: the loudness of the quietest frames, lately.
    floor: f32,
    /// Whether the window being gathered begins with the end of the last one, heard again.
    is_cut: bool,
    /// Where in all the sound so far `buffer` begins: samples.
    start: usize,
    /// Whether the first window is still being gathered.
    is_first: bool,
}

/// A window to hear.
#[derive(Debug, Clone, PartialEq)]
pub struct Window {
    pub sound: Vec<f32>,
    /// Whether it was cut from the last without a pause, and begins with the end of it.
    pub is_cut: bool,
    /// Whether it was cut before a pause: the next begins with the end of it.
    pub is_short: bool,
    /// Where in all the sound it begins: samples.
    pub at: usize,
}

impl Default for Segmenter {
    fn default() -> Self {
        Self::new()
    }
}

impl Segmenter {
    pub fn new() -> Self {
        Self {
            buffer: Vec::new(),
            loudness: Vec::new(),
            pending: Vec::new(),
            speech_frames: 0,
            quiet_frames: 0,
            floor: 0.0,
            is_cut: false,
            start: 0,
            is_first: true,
        }
    }

    /// Loud enough, over the room's quiet, to be speech.
    fn threshold(&self) -> f32 {
        (self.floor * 3.0).max(MIN_SPEECH_RMS)
    }

    /// Takes 16 kHz sound; gives back the windows it completes.
    pub fn push(&mut self, samples: &[f32]) -> Vec<Window> {
        self.pending.extend_from_slice(samples);
        let mut windows = Vec::new();
        let whole = self.pending.len() / FRAME * FRAME;
        let frames: Vec<f32> = self.pending.drain(..whole).collect();
        for frame in frames.chunks(FRAME) {
            if let Some(window) = self.frame(frame) {
                windows.push(window);
            }
        }
        windows
    }

    /// What has been said since the last pause, once it is enough to hear: the window
    /// being gathered, heard early so the reciter sees the words as they go.
    pub fn current(&self) -> Option<&[f32]> {
        (self.speech_frames >= MIN_SPEECH_FRAMES).then_some(&self.buffer[..])
    }

    /// Once the reciter has gone quiet, the window as it will be if the quiet goes on: to be
    /// heard while the pause is waited out. None while they speak.
    pub fn hushed(&self) -> Option<&[f32]> {
        let is_hushed = self.speech_frames >= MIN_SPEECH_FRAMES && self.quiet_frames >= HUSH_FRAMES;
        is_hushed.then(|| &self.buffer[..(self.loudness.len() - self.quiet_frames + MARGIN_FRAMES) * FRAME])
    }

    /// Whether the window being gathered begins with the end of the last one.
    pub fn is_cut(&self) -> bool {
        self.is_cut
    }

    /// What is left when the reciter stops, if it holds any speech.
    pub fn finish(&mut self) -> Option<Window> {
        let rest = std::mem::take(&mut self.pending);
        self.buffer.extend_from_slice(&rest);
        let window = (self.speech_frames >= LAST_SPEECH_FRAMES).then(|| Window { sound: std::mem::take(&mut self.buffer), is_cut: self.is_cut, is_short: false, at: self.start });
        *self = Self::new();
        window
    }

    fn frame(&mut self, frame: &[f32]) -> Option<Window> {
        let loud = rms(frame);
        let quiet = loud.max(MIN_FLOOR);
        let before = self.floor;
        self.floor = if self.floor == 0.0 { quiet.min(FIRST_FLOOR) } else { quiet.min(self.floor * FLOOR_RISE) };
        let is_speech = loud > self.threshold();

        self.buffer.extend_from_slice(frame);
        self.loudness.push(loud);
        if is_speech {
            self.speech_frames += 1;
            self.quiet_frames = 0;
        } else {
            self.quiet_frames += 1;
        }

        // The room found quieter than it seemed: what was taken for it may have been speech.
        if self.is_first && self.floor < before {
            self.recount();
        }
        // Nothing said yet: keep only a little silence before the speech to come.
        if self.speech_frames == 0 {
            self.keep_last(if self.is_first { START_FRAMES } else { MARGIN_FRAMES });
            return None;
        }
        if self.is_first {
            let threshold = self.threshold();
            let first = self.loudness.iter().position(|&loud| loud > threshold).unwrap_or(0);
            self.keep_last(self.loudness.len() - first.saturating_sub(MARGIN_FRAMES));
        }
        if self.quiet_frames >= PAUSE_FRAMES {
            if self.speech_frames >= MIN_SPEECH_FRAMES {
                // Cut in the pause, a little silence after the last word.
                let cut = self.loudness.len() - self.quiet_frames + MARGIN_FRAMES;
                return Some(self.cut(cut, 0));
            }
            if self.quiet_frames > PAUSE_FRAMES * 4 {
                if self.speech_frames >= LAST_SPEECH_FRAMES {
                    // A short ayah alone, "طه": heard once the reciter has long paused.
                    let cut = self.loudness.len() - self.quiet_frames + MARGIN_FRAMES;
                    return Some(self.cut(cut, 0));
                }
                // A cough, a click: too short to be words, and long gone.
                self.speech_frames = 0;
                self.keep_last(MARGIN_FRAMES);
            }
        }
        if self.loudness.len() >= MAX_FRAMES {
            let start = self.loudness.len() - CUT_SEARCH_FRAMES;
            let moment = |at: usize| self.loudness[at..at + CUT_FRAMES].iter().sum::<f32>();
            let quietest = (start..=self.loudness.len() - CUT_FRAMES)
                .min_by(|&a, &b| moment(a).total_cmp(&moment(b)))
                .unwrap_or(self.loudness.len() - CUT_FRAMES);
            return Some(self.cut(quietest + CUT_FRAMES / 2, OVERLAP_FRAMES));
        }
        None
    }

    /// The window up to frame `at`; the rest starts the next.
    fn cut(&mut self, at: usize, overlap: usize) -> Window {
        let at = at.min(self.loudness.len());
        let from = at.saturating_sub(overlap);
        let rest = self.buffer[from * FRAME..].to_vec();
        self.buffer.truncate(at * FRAME);
        let window = Window { sound: std::mem::replace(&mut self.buffer, rest), is_cut: self.is_cut, is_short: overlap > 0, at: self.start };
        self.start += from * FRAME;
        self.is_cut = overlap > 0;
        self.loudness.drain(..from);
        self.is_first = false;
        self.recount();
        if self.speech_frames == 0 {
            self.keep_last(MARGIN_FRAMES);
        }
        window
    }

    /// Which frames are speech, over the room's quiet as it is now known.
    fn recount(&mut self) {
        let threshold = self.threshold();
        self.speech_frames = self.loudness.iter().filter(|&&loud| loud > threshold).count();
        self.quiet_frames = self.loudness.iter().rev().take_while(|&&loud| loud <= threshold).count();
    }

    /// Nothing is being said: only a little of the quiet is kept, and none of the last window's end.
    fn keep_last(&mut self, frames: usize) {
        self.is_cut = false;
        if self.loudness.len() > frames {
            let drop = self.loudness.len() - frames;
            self.loudness.drain(..drop);
            self.buffer.drain(..drop * FRAME);
            self.start += drop * FRAME;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Like speech: a voice rising and falling a few times a second, syllable by syllable.
    fn tone(seconds: f32, loud: f32) -> Vec<f32> {
        (0..(seconds * RATE as f32) as usize)
            .map(|i| {
                let t = i as f32 / RATE as f32;
                loud * (i as f32 * 0.07).sin() * (0.55 + 0.45 * (t * 4.0 * std::f32::consts::TAU).sin())
            })
            .collect()
    }

    fn silence(seconds: f32) -> Vec<f32> {
        // A quiet room is never quite silent.
        (0..(seconds * RATE as f32) as usize).map(|i| 0.0005 * (i as f32 * 1.3).sin()).collect()
    }

    fn seconds(window: &[f32]) -> f32 {
        window.len() as f32 / RATE as f32
    }

    #[test]
    fn a_long_stretch_with_no_gap_is_still_speech() {
        // A measured reciter, drawing out the vowels: 25 s never quieter than speech.
        let mut segmenter = Segmenter::new();
        let mut windows = segmenter.push(&silence(2.0));
        windows.extend(segmenter.push(&tone(25.0, 0.2)));
        windows.extend(segmenter.push(&silence(1.0)));
        let heard: f32 = windows.iter().map(|window| seconds(&window.sound)).sum();
        assert!(heard >= 24.5, "{heard}");
    }

    #[test]
    fn a_pause_after_speech_ends_a_window_and_silence_alone_makes_none() {
        let mut segmenter = Segmenter::new();
        assert!(segmenter.push(&silence(3.0)).is_empty());
        let mut windows = segmenter.push(&tone(2.0, 0.2));
        windows.extend(segmenter.push(&silence(1.0)));
        assert_eq!(windows.len(), 1);
        // The speech, and a little silence either side: not the 3 s before.
        assert!((2.0..2.6).contains(&seconds(&windows[0].sound)), "{}", seconds(&windows[0].sound));
        assert!(segmenter.push(&silence(5.0)).is_empty());
        assert!(segmenter.finish().is_none());
    }

    #[test]
    fn a_reciter_already_speaking_as_the_mic_opens_is_heard_from_the_start() {
        // No gap for 4 s, in a room not quiet: then a short one.
        let noisy = |sound: Vec<f32>| sound.iter().enumerate().map(|(i, s)| s + 0.01 * (i as f32 * 1.7).sin()).collect::<Vec<f32>>();
        let steady = |seconds: f32| (0..(seconds * RATE as f32) as usize).map(|i| 0.06 * (i as f32 * 0.07).sin()).collect::<Vec<f32>>();
        for voice in [0.06, 0.3] {
            let mut segmenter = Segmenter::new();
            let mut windows = segmenter.push(&noisy(steady(4.0).iter().map(|s| s * voice / 0.06).collect()));
            windows.extend(segmenter.push(&noisy(silence(1.0))));
            assert_eq!(windows.len(), 1, "{voice}");
            assert!(seconds(&windows[0].sound) >= 4.0 && windows[0].at == 0, "{voice}: {} from {}", seconds(&windows[0].sound), windows[0].at);
        }
    }

    #[test]
    fn each_ayah_is_its_own_window() {
        let mut segmenter = Segmenter::new();
        let mut windows = Vec::new();
        for _ in 0..3 {
            windows.extend(segmenter.push(&tone(3.0, 0.2)));
            windows.extend(segmenter.push(&silence(0.8)));
        }
        assert_eq!(windows.len(), 3);
    }

    #[test]
    fn a_short_breath_does_not_end_a_window() {
        let mut segmenter = Segmenter::new();
        let mut windows = segmenter.push(&tone(2.0, 0.2));
        windows.extend(segmenter.push(&silence(0.2)));
        windows.extend(segmenter.push(&tone(2.0, 0.2)));
        windows.extend(segmenter.push(&silence(1.0)));
        assert_eq!(windows.len(), 1);
        assert!(seconds(&windows[0].sound) > 4.0);
    }

    #[test]
    fn speech_without_a_pause_is_cut_every_12_seconds_at_most() {
        let mut segmenter = Segmenter::new();
        let windows = segmenter.push(&tone(40.0, 0.2));
        assert!(windows.len() >= 3, "{}", windows.len());
        assert!(windows.iter().all(|window| (7.0..=12.0).contains(&seconds(&window.sound))));
        let last = segmenter.finish().expect("the rest is speech");
        assert!(!windows[0].is_cut && windows[1..].iter().all(|window| window.is_cut) && last.is_cut);
        // Each cut without a pause hears its last second again in the next window.
        let heard: f32 = windows.iter().map(|window| seconds(&window.sound)).sum::<f32>() + seconds(&last.sound);
        let again = windows.len() as f32 * OVERLAP_FRAMES as f32 * FRAME as f32 / RATE as f32;
        assert!((39.9..40.1).contains(&(heard - again)), "{heard} - {again}");
    }

    #[test]
    fn what_is_said_before_a_pause_can_be_heard_early() {
        let mut segmenter = Segmenter::new();
        segmenter.push(&silence(1.0));
        assert!(segmenter.current().is_none());
        segmenter.push(&tone(2.0, 0.2));
        let so_far = segmenter.current().expect("two seconds of speech");
        assert!((1.9..2.6).contains(&seconds(so_far)), "{}", seconds(so_far));
        let windows = segmenter.push(&silence(1.0));
        assert_eq!(windows.len(), 1);
        assert!(segmenter.current().is_none());
    }

    #[test]
    fn the_window_is_known_before_its_pause_is_over() {
        let mut segmenter = Segmenter::new();
        segmenter.push(&silence(1.0));
        segmenter.push(&tone(2.0, 0.2));
        assert!(segmenter.hushed().is_none());
        assert!(segmenter.push(&silence(0.3)).is_empty());
        let hushed = segmenter.hushed().expect("gone quiet").to_vec();
        let windows = segmenter.push(&silence(0.3));
        assert!(windows.len() == 1 && windows[0].sound == hushed && !windows[0].is_cut);
        assert!(segmenter.hushed().is_none());
    }

    #[test]
    fn stopping_mid_ayah_hears_what_was_said() {
        let mut segmenter = Segmenter::new();
        assert!(segmenter.push(&tone(1.5, 0.2)).is_empty());
        assert!(segmenter.finish().is_some());
    }

    #[test]
    fn a_click_is_not_speech() {
        let mut segmenter = Segmenter::new();
        let mut windows = segmenter.push(&tone(0.1, 0.3));
        windows.extend(segmenter.push(&silence(4.0)));
        assert!(windows.is_empty());
        assert!(segmenter.finish().is_none());
    }

    #[test]
    fn a_window_is_halved_in_the_gap_between_its_two_parts() {
        let window = [tone(3.0, 0.1), silence(0.4), tone(5.0, 0.1)].concat();
        let (first, second) = halves(&window).expect("halved");
        let at = seconds(first);
        assert!((3.0..3.4).contains(&at), "cut at {at}s");
        assert_eq!(first.len() + second.len(), window.len());
        assert!(halves(&tone(0.5, 0.1)).is_none());
    }

    #[test]
    fn resampling_keeps_the_length_in_time() {
        for from in [44_100, 48_000, 16_000, 8_000] {
            let mut resampler = Resampler::new(from);
            let mut out = Vec::new();
            resampler.push(&vec![0.5; from as usize], &mut out);
            assert!((out.len() as i64 - RATE as i64).abs() <= 1, "{from}: {}", out.len());
            assert!(out.iter().all(|&s| (s - 0.5).abs() < 1e-4));
        }
        assert_eq!(to_mono(&[1.0, 0.0, 0.5, 0.5], 2), vec![0.5, 0.5]);
    }

    #[test]
    fn a_window_after_a_long_quiet_shares_nothing_with_the_one_cut_before_it() {
        let mut segmenter = Segmenter::new();
        let mut windows = segmenter.push(&tone(12.2, 0.2));
        assert_eq!(windows.len(), 1);
        windows.extend(segmenter.push(&silence(6.0)));
        let before = windows.len();
        windows.extend(segmenter.push(&tone(3.0, 0.2)));
        windows.extend(segmenter.push(&silence(1.5)));
        assert_eq!(windows.len(), before + 1);
        assert!(!windows[before].is_cut);
    }
}

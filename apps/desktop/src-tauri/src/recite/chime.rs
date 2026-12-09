//! The quiet sound of a mistake heard while reciting, played here rather than in the
//! web view: the web view keeps sound not made from a click silent, and a mistake is
//! heard long after the click that started the recital.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::time::Duration;

/// Two soft notes, falling: (pitch in Hz, start in seconds).
const NOTES: [(f32, f32); 2] = [(740.0, 0.0), (494.0, 0.17)];
const NOTE_SECONDS: f32 = 0.3;
const LOUDNESS: f32 = 0.22;

/// The chime's sound at `t` seconds: triangle notes, each rising fast and fading.
fn sample(t: f32) -> f32 {
    NOTES
        .iter()
        .map(|&(pitch, start)| {
            let at = t - start;
            if !(0.0..NOTE_SECONDS).contains(&at) {
                return 0.0;
            }
            let phase = (at * pitch).fract();
            let triangle = 4.0 * (phase - 0.5).abs() - 1.0;
            let rise = (at / 0.015).min(1.0);
            let fade = (-at * 18.0).exp();
            triangle * rise * fade * LOUDNESS
        })
        .sum()
}

/// Plays the chime once on the default output, without waiting for it.
#[tauri::command]
pub fn recite_chime() {
    let _ = std::thread::Builder::new().name("recite-chime".into()).spawn(|| {
        if let Err(error) = play() {
            eprintln!("recite: no chime: {error}");
        }
    });
}

fn play() -> Result<(), String> {
    let device = cpal::default_host().default_output_device().ok_or("no speaker found")?;
    let config = device.default_output_config().map_err(|error| error.to_string())?;
    let channels = usize::from(config.channels());
    let rate = config.sample_rate() as f32;
    let mut frame = 0usize;
    let mut next = move || {
        let value = sample(frame as f32 / rate);
        frame += 1;
        value
    };
    let on_error = |error: cpal::Error| eprintln!("recite: chime: {error}");
    let stream = match config.sample_format() {
        cpal::SampleFormat::F32 => device.build_output_stream(
            config.into(),
            move |data: &mut [f32], _: &_| {
                for frame in data.chunks_mut(channels) {
                    frame.fill(next());
                }
            },
            on_error,
            None,
        ),
        cpal::SampleFormat::I16 => device.build_output_stream(
            config.into(),
            move |data: &mut [i16], _: &_| {
                for frame in data.chunks_mut(channels) {
                    frame.fill((next() * 32767.0) as i16);
                }
            },
            on_error,
            None,
        ),
        other => return Err(format!("the speaker's format ({other}) is not supported")),
    }
    .map_err(|error| error.to_string())?;
    stream.play().map_err(|error| error.to_string())?;
    std::thread::sleep(Duration::from_millis(600));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_chime_is_two_quiet_notes_then_silence() {
        let loudest = |from: f32, to: f32| (0..1000).map(|i| sample(from + (to - from) * i as f32 / 1000.0).abs()).fold(0.0, f32::max);
        assert!(loudest(0.0, 0.1) > 0.1);
        assert!(loudest(0.17, 0.27) > 0.1);
        assert!(loudest(0.0, 0.6) <= LOUDNESS * 1.01);
        assert_eq!(loudest(0.48, 0.6), 0.0);
    }

    /// Plays it on this machine's speaker: `cargo test -- --ignored plays_the_chime`.
    #[test]
    #[ignore]
    fn plays_the_chime() {
        play().unwrap();
    }
}

let context: AudioContext | undefined

/** A soft rustle of paper, as a page turns: a short burst of filtered noise. */
export function rustle() {
  if (typeof AudioContext === 'undefined') {
    return
  }
  try {
    context ??= new AudioContext()
    const length = Math.round(context.sampleRate * 0.32)
    const buffer = context.createBuffer(1, length, context.sampleRate)
    const samples = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) {
      samples[i] = Math.random() * 2 - 1
    }
    const noise = context.createBufferSource()
    noise.buffer = buffer
    const filter = context.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = 2400
    filter.Q.value = 0.7
    const gain = context.createGain()
    const now = context.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(0.05, now + 0.06)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32)
    noise.connect(filter).connect(gain).connect(context.destination)
    noise.start(now)
  } catch {
    // No sound: the page turns all the same.
  }
}

/**
 * Two soft notes, falling: that a mistake was heard while reciting. Gentle, but clear
 * enough to notice mid-recital, and short, so as not to be heard by the mic as words.
 */
export function nudge() {
  if (typeof AudioContext === 'undefined') {
    return
  }
  try {
    context ??= new AudioContext()
    void context.resume()
    const notes: [number, number][] = [
      [740, 0],
      [494, 0.17],
    ]
    for (const [frequency, start] of notes) {
      const tone = context.createOscillator()
      const gain = context.createGain()
      const at = context.currentTime + start
      tone.type = 'triangle'
      tone.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(0.22, at + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3)
      tone.connect(gain).connect(context.destination)
      tone.start(at)
      tone.stop(at + 0.32)
    }
  } catch {
    // No sound: the mark on the page is enough.
  }
}

/**
 * Readies sound from a click, for one to play later without one: the web view keeps
 * sound made outside a click silent, otherwise.
 */
export function wakeSound() {
  if (typeof AudioContext === 'undefined') {
    return
  }
  try {
    context ??= new AudioContext()
    void context.resume()
  } catch {
    // No sound to wake.
  }
}

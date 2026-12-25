// A recital's own sound, ayah by ayah: where in it each was said, how it is cut out to be
// played, and how a recital that is over is kept with it and read back.

import { useCallback, useEffect, useRef, useState } from 'react'

import { placesIn, type AyahRef, type ReciteWord } from '@mushaf/core'

import type { KeptRecitals, Span } from './platform.ts'
import type { Review } from './Recite.tsx'

/** Some of an ayah said without a long silence, in seconds; how far off each end may be, where only the words tell it. */
interface Piece extends Span {
  slackFrom: number
  slackTo: number
}
/** Where an ayah was said: in one piece, or more, with long silences between. */
export type Take = Piece[]
export type Takes = ReadonlyMap<number, Take>

// Between two ayahs said without a pause, the moment is told by how long their words are,
// then looked for about there: the quietest.
const SLACK = 1.2
// A silence as long as this, in seconds, is not played back: a reciter trying to remember.
const LONG_SILENCE = 3
/** Before a stretch cut from the last without a pause, which begins with the end of that one. */
const CUT = '…'

/** How many words of the text were found: one heard as two is one. */
const covered = (places: { index: number }[]) => new Set(places.map(place => place.index)).size

/**
 * The takes with what a stretch adds: the ayah the reciter was in when it began, at word
 * `came`, up to word `got`, which it brought them to; of `tokens`, the words to recite and
 * what the text has after them. An ayah gone on with after a mistake has both in its take;
 * one begun again from its first word is begun again in it too.
 */
export function takesWith(takes: Takes, words: ReciteWord[], tokens: string[], text: string, at: Span, came: number, got: number): Takes {
  const ayah = words[Math.min(came, words.length - 1)]?.ayah
  const start = words.findIndex(word => word.ayah === ayah)
  if (got <= start) {
    return takes
  }
  const next = new Map(takes)
  // The last word come to, what was said after it may be what the text has there: if as much
  // of the words to recite is found so.
  const placed = (from: number) => {
    const own = placesIn(text, tokens, from, Math.max(from, got))
    const withAfter = got === words.length ? placesIn(text, tokens, from, tokens.length).filter(place => place.index < got) : []

    return covered(withAfter) >= covered(own) ? withAfter : own
  }
  // Gone on with from where they were, if that is as much of it as from the ayah's start: a
  // word said there may be the ayah's first one too.
  const [all, goneOn] = [placed(start), placed(came)]
  const places = covered(goneOn) >= covered(all) ? goneOn : all
  if (ayah !== undefined && !text.startsWith(CUT) && places.some(place => place.index === start)) {
    next.delete(ayah)
  }
  const said = new Map<number, Piece>()
  for (const place of places) {
    const { ayah } = words[place.index] as ReciteWord
    const long = at.to - at.from
    const first = said.get(ayah) ?? { from: at.from + place.start * long, slackFrom: place.start === 0 ? 0 : SLACK }
    said.set(ayah, { from: first.from, slackFrom: first.slackFrom, to: at.from + place.end * long, slackTo: place.end === 1 ? 0 : SLACK })
  }
  for (const [ayah, piece] of said) {
    const before = next.get(ayah) ?? []
    const last = before.at(-1)
    if (!last || piece.from - last.to > LONG_SILENCE) {
      next.set(ayah, [...before, piece])
    } else {
      const start = last.from <= piece.from ? last : piece
      const end = last.to >= piece.to ? last : piece
      next.set(ayah, [...before.slice(0, -1), { from: start.from, slackFrom: start.slackFrom, to: end.to, slackTo: end.slackTo }])
    }
  }

  return next
}

const RATE = 16_000
/** The quiet looked for: this long, in samples. */
const QUIET = RATE * 0.08

/** The middle of the quietest moment of some sound, between two places in it. */
export function quietest(sound: Int16Array, from: number, to: number): number {
  let [best, least] = [Math.round((from + to) / 2), Infinity]
  for (let at = Math.max(0, Math.round(from)); at + QUIET <= Math.min(sound.length, to); at += QUIET / 4) {
    let loud = 0
    for (let i = at; i < at + QUIET; i += 4) {
      loud += Math.abs(sound[i] as number)
    }
    if (loud < least) {
      ;[best, least] = [at + QUIET / 2, loud]
    }
  }

  return best
}

/** Sound as a WAV file, made as loud as it goes: a phone's mic is quiet beside a recording. */
export function toWav(sound: Int16Array): ArrayBuffer {
  const loudest = sound.reduce((most, one) => Math.max(most, Math.abs(one)), 1)
  const gain = Math.min(10, 29_000 / loudest)
  const file = new DataView(new ArrayBuffer(44 + sound.length * 2))
  const write = (at: number, text: string) => [...text].forEach((letter, i) => file.setUint8(at + i, letter.charCodeAt(0)))
  write(0, 'RIFF')
  file.setUint32(4, 36 + sound.length * 2, true)
  write(8, 'WAVEfmt ')
  file.setUint32(16, 16, true)
  file.setUint16(20, 1, true)
  file.setUint16(22, 1, true)
  file.setUint32(24, RATE, true)
  file.setUint32(28, RATE * 2, true)
  file.setUint16(32, 2, true)
  file.setUint16(34, 16, true)
  write(36, 'data')
  file.setUint32(40, sound.length * 2, true)
  sound.forEach((one, i) => file.setInt16(44 + i * 2, one * gain, true))

  return file.buffer
}

/** A piece of the recital's sound, cut where it is quietest. */
async function cutOut(kept: KeptRecitals, id: string, { from, to, slackFrom, slackTo }: Piece): Promise<Int16Array> {
  const sound = new Int16Array(await kept.sound(id, { from: Math.max(0, from - slackFrom), to: to + slackTo }))
  const half = sound.length / 2
  const start = 2 * Math.min(slackFrom, from) * RATE
  const end = 2 * slackTo * RATE

  return sound.subarray(
    start > 0 ? quietest(sound, 0, Math.min(start, half)) : 0,
    end > 0 ? quietest(sound, Math.max(sound.length - end, half), sound.length) : sound.length,
  )
}

/** An ayah's take, one piece after another. */
async function soundOf(kept: KeptRecitals, id: string, take: Take): Promise<Blob> {
  const pieces = await Promise.all(take.map(piece => cutOut(kept, id, piece)))
  const whole = new Int16Array(pieces.reduce((sum, piece) => sum + piece.length, 0))
  let at = 0
  for (const piece of pieces) {
    whole.set(piece, at)
    at += piece.length
  }

  return new Blob([toWav(whole)], { type: 'audio/wav' })
}

/** Plays the reciter's own ayahs, one at a time. */
export function useTakes(kept: KeptRecitals | undefined, review: Review) {
  const [playing, setPlaying] = useState<number>()
  const [hasFailed, setHasFailed] = useState(false)
  const audio = useRef<HTMLAudioElement>(undefined)
  // What was asked for last: a sound that comes late is not played over it.
  const asked = useRef(0)
  const stop = useCallback(() => {
    asked.current++
    if (audio.current) {
      audio.current.pause()
      URL.revokeObjectURL(audio.current.src)
      audio.current.onended = null
    }
    setPlaying(undefined)
  }, [])
  useEffect(() => stop, [stop])

  const play = async (ayah: AyahRef, onEnd?: () => void) => {
    const take = review.takes.get(ayah.ayah)
    if (!kept || !take || review.recording === undefined) {
      return
    }
    stop()
    const mine = asked.current
    const player = (audio.current ??= new Audio())
    setPlaying(ayah.ayah)
    setHasFailed(false)
    try {
      const sound = await soundOf(kept, review.recording, take)
      if (mine !== asked.current) {
        return
      }
      player.src = URL.createObjectURL(sound)
      player.onended = () => {
        stop()
        onEnd?.()
      }
      await player.play()
    } catch {
      if (mine === asked.current) {
        stop()
        setHasFailed(true)
      }
    }
  }

  return { playing, hasFailed, play, stop, has: (ayah: number) => kept !== undefined && review.recording !== undefined && review.takes.has(ayah) }
}

/** A review as it is kept beside its sound. */
export const toKept = ({ retries, takes, recording: _, ...rest }: Review) => ({ v: 1, ...rest, retries: [...retries], takes: [...takes] })

/** A review read back; nothing, if it is not one this app can show. */
export function fromKept(id: string, kept: unknown): Review | undefined {
  const review = kept as Partial<ReturnType<typeof toKept>> | null
  const isWhole =
    review?.v === 1 &&
    review.range !== undefined &&
    review.counts !== undefined &&
    [review.outcomes, review.extras, review.retries, review.takes].every(Array.isArray) &&
    review.takes?.every(([, take]) => Array.isArray(take))
  if (!isWhole) {
    return undefined
  }
  const { v: _, retries, takes, ...rest } = review as ReturnType<typeof toKept>

  return { ...rest, reached: rest.reached, recording: id, retries: new Map(retries), takes: new Map(takes) }
}

import { useCallback, useEffect, useRef, useState } from 'react'

import { hasSurah, reciterOf, SPEEDS, stepAyah, type AyahRange, type AyahRef } from '@mushaf/core'
import { ChevronDown, Pause, Play, Repeat, SkipBack, SkipForward, X } from 'lucide-react'

import { useReader } from './context.tsx'
import type { Library, ReaderData, Recitation } from './platform.ts'
import { RangePicker } from './RangePicker.tsx'

/** The ayah being recited, and the word in it, by its position, when one is. */
export interface Heard {
  surah: number
  ayah: number
  word: number | undefined
}

/** What a listener hears again and again, to learn it: each ayah, or a passage. */
export interface Repetition {
  what: 'off' | 'ayah' | 'range'
  range: AyahRange | undefined
  /** How many times each is heard; Infinity for until stopped. */
  times: number
}

export const REPEAT_TIMES = [2, 3, 5, 10, Infinity] as const
const NO_REPETITION: Repetition = { what: 'off', range: undefined, times: 3 }

type Timed = Recitation['ayahs'][number]

const LAST_SURAH = 114

/** A seek can land this many ms short of where it was sent, still in the word before. */
const SEEK_SHORT = 30

/** Where `ms` falls in a recitation: its ayah, and the word in it; the ayah just heard, in the pause after it. */
export function heardAt(recitation: Recitation, surah: number, ms: number): Heard | undefined {
  const ayah = recitation.ayahs.findLast(one => ms + SEEK_SHORT >= one.from)

  return ayah && { surah, ayah: ayah.ayah, word: ayah.words.find(word => ms >= word.from && ms < word.to)?.position }
}

/** The stretch of a recitation in ms from the first of some ayahs to the last, and its last place in `ayahs`. */
function stretchOf(ayahs: Timed[], from: number, to: number): { from: number; to: number; last: number } | undefined {
  const first = ayahs.find(one => one.ayah >= from && one.ayah <= to)
  const last = ayahs.findLastIndex(one => one.ayah >= from && one.ayah <= to)

  return first && last >= 0 ? { from: first.from, to: (ayahs[last] as Timed).to, last } : undefined
}

export type RecitationProblem = 'failed' | 'lacks-surah' | 'lacks-ayah'

/** Something heard over: where, how many more times, and what follows it. */
interface Lap {
  from: number
  to: number
  /** The place in `ayahs` of its last one. */
  last: number
  left: number
  then: 'next' | 'stop'
}

interface StartOptions {
  /** That ayah alone, once. */
  isAlone?: boolean
  /** Ready to go on, but not playing yet. */
  isPaused?: boolean
  /** How many times the repeated part is still to be heard, if not from the start. */
  left?: number | undefined
}

/**
 * Recites from an ayah on, surah after surah, and says which word is heard as it is.
 * `onProblem` hears of a recitation that would not load or play, or a surah or an ayah
 * the reciter has not recorded.
 */
export function useRecitation(
  library: Library | undefined,
  data: ReaderData,
  { reciter, speed, onProblem }: { reciter: string; speed: number; onProblem: (problem: RecitationProblem, at: AyahRef) => void },
) {
  const audio = useRef<HTMLAudioElement>(null)
  const loaded = useRef<{ reciter: string; surah: number; recitation: Recitation }>(undefined)
  // Where to start, in s, until the audio knows its length: WebKit drops a seek made before.
  const seeking = useRef<number>(undefined)
  const [heard, setHeard] = useState<Heard>()
  const heardRef = useRef(heard)
  heardRef.current = heard
  const [isOn, setIsOn] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  // Whether it should be playing, as last asked: a recitation loading is not yet.
  const isWanted = useRef(false)
  const isAlone = useRef(false)
  const [repetition, setRepetition] = useState(NO_REPETITION)
  const repeatRef = useRef(repetition)
  const lap = useRef<Lap>(undefined)
  const [timesLeft, setTimesLeft] = useState<number>()
  // Of several starts, only the last goes on once its recitation has loaded.
  const asked = useRef(0)
  const latest = useRef({ onProblem, speed, reciter })
  latest.current = { onProblem, speed, reciter }

  const stop = useCallback(() => {
    asked.current++
    isWanted.current = false
    isAlone.current = false
    audio.current?.pause()
    loaded.current = undefined
    lap.current = undefined
    setIsOn(false)
    setIsPlaying(false)
    setHeard(undefined)
    setTimesLeft(undefined)
  }, [])

  /** Begins what is to be heard over from an ayah, if anything is. */
  const beginLap = useCallback((recitation: Recitation, ayah: number, left?: number) => {
    const { what, range, times } = repeatRef.current
    const isRange = what === 'range' && range
    const stretch = isAlone.current || what === 'ayah' ? stretchOf(recitation.ayahs, ayah, ayah) : isRange ? stretchOf(recitation.ayahs, range.from, range.to) : undefined
    lap.current = stretch && { ...stretch, left: isAlone.current ? 1 : (left ?? times), then: isAlone.current || isRange ? 'stop' : 'next' }
    setTimesLeft(stretch && !isAlone.current ? lap.current?.left : undefined)
  }, [])

  const play = useCallback((player: HTMLAudioElement) => {
    isWanted.current = true

    return player.play()
  }, [])

  const start = useCallback(
    async ({ surah, ayah }: AyahRef, { isAlone: alone = false, isPaused = false, left }: StartOptions = {}) => {
      if (!library) {
        return
      }
      const mine = ++asked.current
      const { reciter: id } = latest.current
      const giveUp = (problem: RecitationProblem) => {
        stop()
        latest.current.onProblem(problem, { surah, ayah })
      }
      if (!hasSurah(reciterOf(id), surah)) {
        giveUp('lacks-surah')

        return
      }
      const player = (audio.current ??= new Audio())
      player.pause()
      isAlone.current = alone
      isWanted.current = !isPaused
      lap.current = undefined
      setIsOn(true)
      setHeard({ surah, ayah, word: undefined })
      try {
        const now = loaded.current
        const isHere = now?.surah === surah && now.reciter === id
        // Until the other is here, there is nothing to go on with.
        loaded.current = isHere ? now : undefined
        const recitation = isHere ? now.recitation : await library.recitation(id, surah)
        if (mine !== asked.current) {
          return
        }
        // A few recordings leave an ayah out: going on, from the one after it.
        const first = recitation.ayahs.find(one => (alone ? one.ayah === ayah : one.ayah >= ayah))
        if (!first) {
          giveUp('lacks-ayah')

          return
        }
        loaded.current = { reciter: id, surah, recitation }
        // One that failed is asked for afresh.
        if (player.src !== recitation.audio || player.error) {
          player.src = recitation.audio
        }
        const { what, range } = repeatRef.current
        if (what === 'range' && range && !alone && (range.surah !== surah || ayah < range.from || ayah > range.to)) {
          // Gone elsewhere, the passage is left behind.
          repeatRef.current = { ...repeatRef.current, what: 'off' }
          setRepetition(repeatRef.current)
        }
        const passage = repeatRef.current
        if (!alone && passage.what === 'range' && passage.range && !stretchOf(recitation.ayahs, passage.range.from, passage.range.to)) {
          giveUp('lacks-ayah')

          return
        }
        beginLap(recitation, first.ayah, left)
        // From the first ayah, the basmala said before it is heard too.
        const at = (ayah === 1 && !lap.current ? 0 : first.from) / 1000
        seeking.current = player.readyState >= HTMLMediaElement.HAVE_METADATA ? undefined : at
        player.currentTime = at
        player.defaultPlaybackRate = latest.current.speed
        player.playbackRate = latest.current.speed
        // Paused while it loaded, it waits.
        if (isWanted.current) {
          await play(player)
        }
      } catch (error) {
        // Paused, or sent elsewhere, before it could begin: that is no failure.
        if (mine === asked.current && !(error instanceof DOMException && error.name === 'AbortError')) {
          giveUp('failed')
        }
      }
    },
    [library, stop, beginLap, play],
  )

  // Follow the audio: the word heard, what is heard over, and on to the next surah.
  useEffect(() => {
    const player = audio.current
    if (!isOn || !player) {
      return
    }
    let frame = 0
    /** At the end of what is heard over: again, on to the next, or done. Whether it moved. */
    const turnLap = (round: Lap, recitation: Recitation): boolean => {
      if (round.left > 1) {
        round.left--
        setTimesLeft(round.left)
        // At the end of the audio it has stopped by itself, not been paused.
        const hadEnded = player.ended
        player.currentTime = round.from / 1000
        if (hadEnded) {
          void play(player)
        }

        return true
      }
      if (round.then === 'stop') {
        stop()

        return true
      }
      const next = recitation.ayahs[round.last + 1]
      if (next) {
        beginLap(recitation, next.ayah)
      } else {
        lap.current = undefined
      }

      return false
    }
    const follow = () => {
      const now = loaded.current
      if (!now || seeking.current !== undefined) {
        return
      }
      const ms = player.currentTime * 1000
      const round = lap.current
      if (round && ms >= round.to && turnLap(round, now.recitation)) {
        return
      }
      const at = heardAt(now.recitation, now.surah, ms)
      if (at) {
        setHeard(before => (before?.ayah === at.ayah && before.word === at.word && before.surah === at.surah ? before : at))
      }
    }
    const tick = () => {
      follow()
      frame = requestAnimationFrame(tick)
    }
    const onPlay = () => {
      setIsPlaying(true)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(tick)
    }
    const onPause = () => {
      setIsPlaying(false)
      cancelAnimationFrame(frame)
    }
    const onEnded = () => {
      const now = loaded.current
      const round = lap.current
      // Sent back to be heard again as it ended, it is not over.
      if (!now || !player.ended) {
        return
      }
      // The last ayah of a surah ends with the audio, sometimes before its time is up.
      if (round && turnLap(round, now.recitation)) {
        return
      }
      if (now.surah < LAST_SURAH) {
        void start({ surah: now.surah + 1, ayah: 1 })
      } else {
        stop()
      }
    }
    const onMetadata = () => {
      if (seeking.current !== undefined) {
        player.currentTime = seeking.current
        seeking.current = undefined
      }
    }
    const onError = () => {
      const at = heardRef.current
      stop()
      latest.current.onProblem('failed', { surah: at?.surah ?? 1, ayah: at?.ayah ?? 1 })
    }
    player.addEventListener('play', onPlay)
    player.addEventListener('pause', onPause)
    player.addEventListener('timeupdate', follow)
    player.addEventListener('ended', onEnded)
    player.addEventListener('loadedmetadata', onMetadata)
    player.addEventListener('error', onError)

    return () => {
      cancelAnimationFrame(frame)
      player.removeEventListener('play', onPlay)
      player.removeEventListener('pause', onPause)
      player.removeEventListener('timeupdate', follow)
      player.removeEventListener('ended', onEnded)
      player.removeEventListener('loadedmetadata', onMetadata)
      player.removeEventListener('error', onError)
    }
  }, [isOn, start, stop, beginLap, play])

  useEffect(() => {
    if (audio.current) {
      audio.current.defaultPlaybackRate = speed
      audio.current.playbackRate = speed
    }
  }, [speed])

  /** Elsewhere, or in another voice, as it was: paused if it was paused, one ayah if it was one. */
  const goTo = useCallback(
    (at: AyahRef, left?: number) => void start(at, { isAlone: isAlone.current, isPaused: !isWanted.current, left }),
    [start],
  )

  // Another reciter goes on from the ayah the last one had reached.
  const last = useRef(reciter)
  useEffect(() => {
    const at = heardRef.current
    if (last.current !== reciter && at) {
      goTo(at, lap.current?.left)
    }
    last.current = reciter
  }, [reciter, goTo])

  // Leaving the reader leaves no sound behind.
  useEffect(() => stop, [stop])

  const pause = useCallback(() => {
    isWanted.current = false
    audio.current?.pause()
  }, [])
  const resume = useCallback(() => {
    const at = heardRef.current
    const player = audio.current
    isWanted.current = true
    // Not loaded yet, it plays once it is.
    if (player && loaded.current) {
      void play(player).catch(() => at && latest.current.onProblem('failed', at))
    }
  }, [play])
  const step = useCallback(
    (by: 1 | -1) => {
      const at = heardRef.current
      const next = at && stepAyah(data.meta, at, by)
      if (next) {
        isAlone.current = false
        goTo(next)
      }
    },
    [data.meta, goTo],
  )
  const repeat = useCallback(
    (change: Partial<Repetition>) => {
      const before = repeatRef.current
      const next = { ...before, ...change }
      repeatRef.current = next
      setRepetition(next)
      const at = heardRef.current
      const now = loaded.current
      const { what, range } = next
      if (!at) {
        return
      }
      if (!now) {
        // Still loading: a passage chosen meanwhile is what to begin with; the rest is looked at then.
        if (what === 'range' && range) {
          isAlone.current = false
          goTo({ surah: range.surah, ayah: range.from })
        }

        return
      }
      isAlone.current = false
      // A new passage is heard from its start, whole each time.
      const isMoved = before.what !== what || before.range?.from !== range?.from || before.range?.surah !== range?.surah
      if (what === 'range' && range && (isMoved || range.surah !== at.surah || at.ayah < range.from || at.ayah > range.to || !stretchOf(now.recitation.ayahs, range.from, range.to))) {
        goTo({ surah: range.surah, ayah: range.from })
      } else if (what === 'ayah' && isMoved) {
        goTo(at)
      } else {
        beginLap(now.recitation, at.ayah)
      }
    },
    [goTo, beginLap],
  )

  return {
    heard,
    isOn,
    isPlaying,
    repetition,
    timesLeft,
    /** From an ayah on. */
    start: useCallback((ayah: AyahRef) => void start(ayah), [start]),
    /** One ayah, once. */
    startAlone: useCallback((ayah: AyahRef) => void start(ayah, { isAlone: true }), [start]),
    stop,
    pause,
    resume,
    step,
    repeat,
  }
}

export type RecitationSession = ReturnType<typeof useRecitation>

const speedLabel = (speed: number, n: (value: number) => string) => `${n(speed)}×`

/** While a recitation is on: who recites and where, pause and go on, ayah by ayah, and what is repeated. */
export function RecitationDock({ recitation, onReciters, onOptions, isOptionsOpen }: { recitation: RecitationSession; onReciters: () => void; onOptions: () => void; isOptionsOpen: boolean }) {
  const { settings, t, n, surahName } = useReader()
  const { heard, isPlaying, repetition, timesLeft } = recitation
  const reciter = reciterOf(settings.reciter)
  const isRepeating = repetition.what !== 'off'
  const isChanged = isRepeating || settings.speed !== 1

  return (
    <div className="dock is-listening" role="region" aria-label={t.recitation}>
      <button type="button" className="dock-place" onClick={onReciters} title={t.chooseReciter}>
        <strong>
          {settings.language === 'ar' ? reciter.nameArabic : reciter.nameLatin}
          <ChevronDown size={14} aria-hidden="true" />
        </strong>
        <span>{heard ? t.ayahOf(surahName(heard.surah), n(heard.ayah)) : t.loading}</span>
      </button>
      {/* As on every player, back is on the left and on is on the right, in Arabic too. */}
      <div className="dock-transport" dir="ltr">
        <button type="button" className="icon-button" onClick={() => recitation.step(-1)} title={t.previousAyah} aria-label={t.previousAyah}>
          <SkipBack size={20} />
        </button>
        {isPlaying ? (
          <button type="button" className="dock-main" onClick={recitation.pause} title={`${t.pauseRecitation} (P)`} aria-label={t.pauseRecitation}>
            <Pause size={22} />
          </button>
        ) : (
          <button type="button" className="dock-main" onClick={recitation.resume} title={`${t.play} (P)`} aria-label={t.play}>
            <Play size={22} />
          </button>
        )}
        <button type="button" className="icon-button" onClick={() => recitation.step(1)} title={t.nextAyah} aria-label={t.nextAyah}>
          <SkipForward size={20} />
        </button>
      </div>
      <div className="dock-end">
        <button type="button" className={`dock-chip${isChanged || isOptionsOpen ? ' is-on' : ''}`} onClick={onOptions} title={t.listenOptions} aria-label={t.listenOptions} aria-expanded={isOptionsOpen}>
          <Repeat size={17} aria-hidden="true" />
          {isRepeating && timesLeft !== undefined ? <span>{timesLeft === Infinity ? '∞' : n(timesLeft)}</span> : null}
          <span>{speedLabel(settings.speed, n)}</span>
        </button>
        <button type="button" className="icon-button" onClick={recitation.stop} title={t.stopRecitation} aria-label={t.stopRecitation}>
          <X size={18} />
        </button>
      </div>
    </div>
  )
}

/** How a recitation is heard: who recites it, how fast, and what is said again. */
export function ListenPanel({ recitation, onReciters, at }: { recitation: RecitationSession; onReciters: () => void; at: AyahRef }) {
  const { settings, update, t, n } = useReader()
  const { repetition } = recitation
  const reciter = reciterOf(settings.reciter)
  const place = recitation.heard ?? at
  const whats: [Repetition['what'], string][] = [
    ['off', t.repeatOff],
    ['ayah', t.repeatAyah],
    ['range', t.repeatRange],
  ]
  const setWhat = (what: Repetition['what']) =>
    recitation.repeat({ what, ...(what === 'range' && repetition.range?.surah !== place.surah ? { range: { surah: place.surah, from: place.ayah, to: place.ayah } } : {}) })

  return (
    <div className="panel-list panel-form">
      <button type="button" className="panel-choice" onClick={onReciters}>
        <span>{t.reciter}</span>
        <strong>{settings.language === 'ar' ? reciter.nameArabic : reciter.nameLatin}</strong>
      </button>
      <div className="field">
        <span className="field-label">{t.speed}</span>
        <div className="segmented" dir="ltr">
          {SPEEDS.map(speed => (
            <button key={speed} type="button" aria-pressed={settings.speed === speed} onClick={() => update(current => ({ ...current, speed }))}>
              {speedLabel(speed, n)}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="field-label">{t.repeat}</span>
        <div className="segmented">
          {whats.map(([what, label]) => (
            <button key={what} type="button" aria-pressed={repetition.what === what} onClick={() => setWhat(what)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {repetition.what === 'range' && repetition.range ? <RangePicker range={repetition.range} onChange={range => recitation.repeat({ range })} /> : null}
      {repetition.what !== 'off' ? (
        <div className="field">
          <span className="field-label">{t.repeatTimes}</span>
          <div className="segmented">
            {REPEAT_TIMES.map(times => (
              <button key={times} type="button" aria-pressed={repetition.times === times} onClick={() => recitation.repeat({ times })}>
                {times === Infinity ? t.forever : n(times)}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <p className="settings-hint">{t.recitationsCredit}</p>
    </div>
  )
}

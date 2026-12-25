// Reciting from memory: the text of a range hidden, the reciter heard, and each word shown
// as it is reached: right, wrong (with what was heard), or missed. A word the reciter asks
// for is shown, and never counted as remembered.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  afterRetry,
  countOutcomes,
  firstWords,
  followEnd,
  followSoFar,
  followStretch,
  isComplete,
  nextToShow,
  NO_HEARING,
  NOT_FOLLOWING,
  notInText,
  outcomesOf,
  printedGrades,
  printedKey,
  reciteIndex,
  recitalOf,
  restOfAyah,
  toGoOver,
  type AyahRange,
  type AyahRef,
  type Following,
  type OutcomeCounts,
  type PracticedWord,
  type Recital,
  type ReciteWord,
  type WordGrade,
} from '@mushaf/core'
import { Eye, Lightbulb, Mic, MicOff, Square } from 'lucide-react'

import { useReader } from './context.tsx'
import type { Strings } from './i18n.ts'
import type { ReaderData, ReciteBridge } from './platform.ts'
import { nudge, wakeSound } from './sound.ts'
import { takesWith, toKept, type Takes } from './takes.ts'

// The least time between two alerts, so a run of mistakes sounds once.
const ALERT_EVERY = 2000
// The longest the mic is waited for to close, before it is opened again all the same.
const CLOSING = 5000

export type RecitePhase = 'off' | 'starting' | 'listening' | 'finishing' | 'done'

/** How a word on the page shows while reciting: hidden until reached or asked for, then graded; `held`, hidden still, where one was missed. */
export interface WordMark {
  mark: 'hidden' | 'held' | 'shown' | WordGrade
  /** For a wrong word, what was heard instead. */
  heard?: string | undefined
  /** The hidden word the reciter has come to. */
  isNext?: boolean
  /** Shown before it was recited, on asking: not remembered, however it was then said. */
  isHelped?: boolean
}

/** The speech model: whether it is on the device, its size, and its download. */
export interface ModelState {
  isReady: boolean
  size: number
  /** The share downloaded, 0–1, while it downloads. */
  progress: number | undefined
  hasFailed: boolean
}

/** A recital that is over: how it went, and how each ayah recited again since went. */
export interface Review {
  range: AyahRange
  /** The last ayah reached, if any was. */
  reached: AyahRef | undefined
  outcomes: PracticedWord[]
  counts: OutcomeCounts
  /** Runs of words heard that are not in the text, each a mistake: a word put in, another ayah. */
  extras: string[]
  /** Recited to its last word, rather than stopped, or cut off. */
  isComplete: boolean
  /** By ayah, what is left to go over in it since it was recited again; nothing, once it was right. */
  retries: ReadonlyMap<number, PracticedWord[]>
  /** The recital's sound, if it was kept, and where in it each ayah is, as it was last recited. */
  recording: string | undefined
  takes: Takes
}

const NONE: ReadonlySet<string> = new Set()
const isBusy = (phase: RecitePhase) => phase === 'starting' || phase === 'listening' || phase === 'finishing'

interface ReciteOptions {
  /** A quiet sound at a mistake. */
  isAlerting: boolean
  /** Each ayah's first word shows from the start. */
  showFirstWords: boolean
  /** Its sound is kept on the device, to listen to again. */
  isKept: boolean
}

/** A recital of some ayahs: the mic heard through `bridge`, graded against the Mushaf as it goes. */
export function useRecite(bridge: ReciteBridge | undefined, data: ReaderData, { isAlerting, showFirstWords, isKept }: ReciteOptions) {
  const [phase, setPhase] = useState<RecitePhase>('off')
  const phaseRef = useRef(phase)
  const go = useCallback((next: RecitePhase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])
  const [range, setRange] = useState<AyahRange>()
  // What has been heard: each stretch ended by a pause, and the one going on.
  const [following, setFollowing] = useState<Following>(NOT_FOLLOWING)
  // The same, for the mic's events, which come between renders.
  const followingRef = useRef(following)
  // The words heard right so far: while listening, one stays so, rather than hide again for
  // the moment the model takes to hear its stretch again at the pause.
  const heardRight = useRef(new Set<number>())
  // The printed words shown before they were recited.
  const [shown, setShown] = useState(NONE)
  // How loud the mic is, a dozen times a second: put on what shows it, with nothing drawn again.
  const meter = useRef<HTMLSpanElement>(null)
  const [model, setModel] = useState<ModelState>()
  const [error, setError] = useState<string>()
  const [review, setReview] = useState<Review>()
  const reviewRef = useRef(review)
  reviewRef.current = review
  // Without the mic: the reciter checks themself, showing each word as they come to it.
  const [isQuiet, setIsQuiet] = useState(false)
  // An ayah of the review recited again: how it goes is added to the review, not a new one.
  const isRetry = useRef(false)
  const [isRetrying, setIsRetrying] = useState(false)
  // How many mistakes were alerted already; how many alerts so far, and when the last was.
  const told = useRef(0)
  const [alerts, setAlerts] = useState(0)
  const lastAlert = useRef(0)
  // How many careful hearings there have been.
  const [hearings, setHearings] = useState(0)

  const index = useMemo(() => (data.searchText ? reciteIndex(data.searchText, data.layout) : undefined), [data.searchText, data.layout])
  const words: ReciteWord[] = useMemo(
    () => (range && index ? index.words({ surah: range.surah, ayah: range.from }, { surah: range.surah, ayah: range.to }) : []),
    [range, index],
  )
  const expected = useMemo(() => words.map(word => word.token), [words])
  // What comes after them, which a reciter may go on to without a pause.
  const after = useMemo(() => (range && index ? index.after({ surah: range.surah, ayah: range.to }) : []), [range, index])
  const expectedRef = useRef(expected)
  expectedRef.current = expected
  // An ayah recited again is to be said with no help: its first word is not given.
  const given = useMemo(() => (showFirstWords && !isRetrying ? firstWords(words) : NONE), [showFirstWords, isRetrying, words])
  // A word in sight need not be said to go on.
  const isFree = useMemo(() => {
    const inSight = words.map(word => shown.has(printedKey(word)) || given.has(printedKey(word)))

    return (i: number) => inSight[i] === true
  }, [words, shown, given])
  const recital: Recital | undefined = useMemo(
    () => (range && index ? recitalOf(following, expected, isFree, after) : undefined),
    [range, index, following, expected, isFree, after],
  )
  // The same as last drawn, for the mic's events.
  const text = useRef({ words, isFree, beyond: after })
  text.current = { words, isFree, beyond: after }
  const recording = useRef<string>(undefined)
  const takes = useRef<Takes>(new Map())

  const keep = useCallback((next: Following) => {
    followingRef.current = next
    setFollowing(next)
  }, [])

  /** Whether the mic is still wanted, as asked after waiting for it. */
  const isIn = useCallback((one: RecitePhase) => phaseRef.current === one, [])

  // The mic closes in its own time, telling when it has (`onEnded`); it is opened again
  // only after, so that one recital's end is never taken for the next one's.
  const closing = useRef<Promise<void>>(Promise.resolve())
  const closed = useRef(() => {})
  const endedEarly = useRef<{ failure: string | null }>(undefined)
  const closeMic = useCallback(() => {
    closing.current = new Promise(resolve => {
      const timer = setTimeout(resolve, CLOSING)
      closed.current = () => {
        clearTimeout(timer)
        resolve()
      }
    })
    void bridge?.stop()
  }, [bridge])

  /** Lets go of a recording that came to nothing, once the mic is closed. */
  const discard = useCallback(
    (id: string) => {
      void closing.current.then(() => bridge?.kept?.remove(id)).catch(() => {})
    },
    [bridge],
  )
  // Whether a recital's sound could not be kept.
  const [isNotKept, setIsNotKept] = useState(false)
  // The recording last kept with its review.
  const [savedAs, setSavedAs] = useState<string>()

  const quiet = useRef(isQuiet)
  quiet.current = isQuiet
  const close = useRef(() => {})
  const stop = useCallback(() => {
    if (!isIn('listening')) {
      return
    }
    // Nothing was heard, so there is nothing to say of it.
    if (quiet.current) {
      close.current()

      return
    }
    go('finishing')
    closeMic()
  }, [go, isIn, closeMic])

  useEffect(() => {
    if (!bridge) {
      return
    }
    // What the mic of a recital given up still says is not the next one's.
    const isHeard = () => !quiet.current && (phaseRef.current === 'listening' || phaseRef.current === 'finishing')
    const stops = [
      bridge.onHeard((said, at) => {
        if (!isHeard()) {
          return
        }
        const { words, isFree, beyond } = text.current
        const before = followingRef.current
        const after = followStretch(before, said, expectedRef.current, isFree, beyond)
        const recital = recitalOf(after, expectedRef.current, isFree, beyond)
        if (at && recording.current !== undefined) {
          const came = recitalOf({ ...before, hearing: NO_HEARING }, expectedRef.current, isFree, beyond).reached
          takes.current = takesWith(takes.current, words, [...expectedRef.current, ...beyond], said, at, came, recital.reached)
        }
        // The careful hearing stands: what an earlier one had, and it has not, is not kept.
        heardRight.current = new Set()
        setHearings(count => count + 1)
        keep(after)
        if (isComplete(recital)) {
          stop()
        }
      }),
      ...(bridge.onHearing ? [bridge.onHearing(said => isHeard() && keep(followSoFar(followingRef.current, said, expectedRef.current, text.current.isFree, text.current.beyond)))] : []),
      bridge.onLevel(level => meter.current?.style.setProperty('--level', String(level))),
      bridge.onEnded(failure => {
        closed.current()
        // The mic failed as soon as it opened: `begin` is still to hear that it did.
        if (phaseRef.current === 'starting') {
          endedEarly.current = { failure }

          return
        }
        // Of a recital closed: nothing is asked of it any more.
        if (!isHeard()) {
          return
        }
        keep(followEnd(followingRef.current, expectedRef.current, text.current.isFree, text.current.beyond))
        if (failure) {
          setError(failure)
        }
        go('done')
      }),
    ]

    return () => stops.forEach(stop => stop())
  }, [bridge, keep, go, stop])

  /** Finds out whether the speech model is on the device. */
  const checkModel = useCallback(async () => {
    try {
      const { ready, size } = (await bridge?.model()) ?? { ready: false, size: 0 }
      setModel(before => ({ isReady: ready, size, progress: before?.progress, hasFailed: false }))
      if (ready) {
        bridge?.warm?.()
      }
    } catch (failure) {
      setError(String(failure))
    }
  }, [bridge])

  const download = useCallback(async () => {
    if (!bridge) {
      return
    }
    setModel(before => ({ isReady: false, size: before?.size ?? 0, progress: 0, hasFailed: false }))
    try {
      await bridge.download((bytes, total) => setModel(before => before && { ...before, progress: total > 0 ? bytes / total : 0 }))
      setModel(before => before && { ...before, isReady: true, progress: undefined })
    } catch {
      setModel(before => before && { ...before, progress: undefined, hasFailed: true })
    }
  }, [bridge])

  // Each recital's own number: what an earlier one was waiting for is not this one's.
  const attempt = useRef(0)
  const opening = useRef<Promise<unknown>>(Promise.resolve())
  const begin = useCallback(
    async (next: AyahRange, { isRetry: retry = false, isQuiet: isAlone = false } = {}) => {
      if ((!bridge && !isAlone) || !index || isBusy(phaseRef.current)) {
        return
      }
      const mine = ++attempt.current
      const wasDone = phaseRef.current === 'done'
      // Started from a click: sound readied now can alert later.
      wakeSound()
      isRetry.current = retry
      setIsQuiet(isAlone)
      // Before the next drawing: the mic given up may still speak.
      quiet.current = isAlone
      setIsRetrying(retry)
      setRange(next)
      setShown(NONE)
      heardRight.current = new Set()
      told.current = 0
      setAlerts(0)
      // An ayah recited again goes on in the recital's own recording, if it has one.
      const into = retry && isKept ? reviewRef.current?.recording : undefined
      const isToKeep = isKept && (!retry || into !== undefined)
      recording.current = undefined
      takes.current = new Map()
      keep(NOT_FOLLOWING)
      setError(undefined)
      if (!bridge || isAlone) {
        go('listening')

        return
      }
      go('starting')
      await opening.current
      await closing.current
      if (mine !== attempt.current) {
        return
      }
      endedEarly.current = undefined
      const opened = bridge.start(isToKeep, into)
      opening.current = opened.catch(() => {})
      let id: string | null | void = null
      try {
        id = await opened
        const ended = endedEarly.current as { failure: string | null } | undefined
        if (ended) {
          throw ended.failure ?? 'the microphone closed'
        }
        // Closed while the mic was opening: it is not wanted any more.
        if (mine === attempt.current) {
          recording.current = id ?? undefined
          go('listening')
        } else {
          closeMic()
          if (id && !into) {
            discard(id)
          }
        }
      } catch (failure) {
        if (id && !into) {
          discard(id)
        }
        if (mine === attempt.current) {
          setError(String(failure))
          go(retry && wasDone ? 'done' : 'off')
        }
      }
    },
    [bridge, index, keep, go, closeMic, isKept, discard],
  )
  const start = useCallback(
    (next: AyahRange, isAlone = false) => {
      if (!isBusy(phaseRef.current)) {
        setReview(undefined)
        void begin(next, { isQuiet: isAlone })
      }
    },
    [begin],
  )
  /** Recites one ayah of the review again. */
  const retry = useCallback((ayah: AyahRef) => void begin({ surah: ayah.surah, from: ayah.ayah, to: ayah.ayah }, { isRetry: true }), [begin])

  const giveUp = useCallback(() => {
    attempt.current++
    if (isIn('listening') && !quiet.current) {
      closeMic()
    }
    if (isBusy(phaseRef.current) && recording.current !== undefined && !isRetry.current) {
      discard(recording.current)
    }
    recording.current = undefined
    go('off')
    setRange(undefined)
    setReview(undefined)
    setShown(NONE)
    keep(NOT_FOLLOWING)
    setError(undefined)
  }, [keep, go, isIn, closeMic, discard])
  close.current = giveUp

  /** Gives up the mic while it is opening: back to the review an ayah was being recited again from, if one was. */
  const cancel = useCallback(() => {
    if (isRetry.current && isIn('starting')) {
      attempt.current++
      go('done')
    } else {
      giveUp()
    }
  }, [giveUp, go, isIn])

  // Leaving the reader leaves no mic open.
  useEffect(
    () => () => {
      attempt.current++
      if (phaseRef.current === 'listening' && !quiet.current) {
        void bridge?.stop()
      }
    },
    [bridge],
  )

  // Whether the review is of a recital kept before, not of one just over.
  const isOpened = useRef(false)
  // Over: how it went, or how the ayah recited again did.
  useEffect(() => {
    // One opened from those kept has its review already.
    if (phase !== 'done' || !recital || !range || isOpened.current) {
      isOpened.current = false

      return
    }
    const extras = recital.extras.map(run => run.words.join(' '))
    if (isRetry.current) {
      const outcomes = outcomesOf(words, recital, shown)
      if (recital.reached > 0 || extras.length > 0) {
        setReview(before => {
          if (!before) {
            return before
          }
          const retries = new Map(before.retries)
          const first = toGoOver(before.outcomes).find(one => one.ayah === range.from)?.words ?? []
          const had = retries.get(range.from) ?? []
          const left = afterRetry(had.length > 0 ? had : first, outcomes)
          // Said among other words, or short of its end, it is not set right: not even if it
          // had been, the time before. Its first mistakes stand.
          if (left.length === 0 && (extras.length > 0 || error || !isComplete(recital))) {
            retries.delete(range.from)
          } else {
            retries.set(range.from, left)
          }

          return { ...before, retries, takes: new Map([...before.takes, ...takes.current]) }
        })
      }

      return
    }
    const outcomes = outcomesOf(words, recital, shown, given)
    // No ayah of it to hear: nothing of it is kept.
    if (recording.current !== undefined && takes.current.size === 0) {
      discard(recording.current)
    }
    setReview({
      range,
      reached: recital.reached > 0 ? words[recital.reached - 1] : undefined,
      outcomes,
      counts: countOutcomes(outcomes),
      extras,
      isComplete: isComplete(recital) && !error,
      retries: new Map(),
      recording: takes.current.size > 0 ? recording.current : undefined,
      takes: takes.current,
    })
    // The recital is whole once the phase is `done`; nothing after changes it.
  }, [phase])

  // Kept beside its sound, and again as its ayahs are recited again.
  useEffect(() => {
    setIsNotKept(false)
    setSavedAs(undefined)
    let isLast = true
    if (review?.recording !== undefined) {
      const { recording } = review
      bridge?.kept?.save(recording, toKept(review)).then(
        () => isLast && setSavedAs(recording),
        () => isLast && setIsNotKept(true),
      )
    }

    // Changed since, it is kept again: how that goes is what is told.
    return () => {
      isLast = false
    }
  }, [review, bridge])
  /** Goes over a recital kept before. */
  const reopen = useCallback(
    (kept: Review) => {
      if (!isBusy(phaseRef.current)) {
        isOpened.current = true
        setRange(kept.range)
        setIsQuiet(false)
        keep(NOT_FOLLOWING)
        setShown(NONE)
        setError(undefined)
        setReview(kept)
        go('done')
      }
    },
    [go, keep],
  )

  const isLive = phase === 'listening' || phase === 'finishing'
  const show = useCallback((keys: string[]) => setShown(before => (keys.every(key => before.has(key)) ? before : new Set([...before, ...keys]))), [])
  // What the reciter asks for goes only to the page and the counts, never to what was heard.
  // Asked for while the mic is still opening too: a reciter stuck at the start need not wait.
  const canAsk = phase === 'listening' || phase === 'starting'
  const nextAt = useMemo(
    () => (recital && canAsk ? nextToShow(words, recital, new Set([...shown, ...given])) : undefined),
    [recital, canAsk, words, shown, given],
  )
  const showNext = useCallback(() => {
    if (nextAt !== undefined) {
      show([printedKey(words[nextAt] as ReciteWord)])
    }
  }, [nextAt, words, show])
  const showAyah = useCallback(() => {
    if (nextAt !== undefined) {
      show(restOfAyah(words, nextAt).filter(key => !given.has(key)))
    }
  }, [nextAt, words, given, show])

  const heldAt = isLive ? recital?.heldAt : undefined
  // A mistake while listening: the reciter stopped at words missed, going on without them, one
  // word gone past, or other words said on the way. Each sounds once, quietly.
  const gonePast = recital?.grades.filter((grade, i) => (grade === 'wrong' || grade === 'missed') && !following.slips.has(i) && !isFree(i)).length ?? 0
  const mistakesSoFar = following.stops + gonePast + (recital ? notInText(recital).length : 0)
  useEffect(() => {
    if (!isLive || mistakesSoFar <= told.current) {
      return
    }
    told.current = mistakesSoFar
    const now = Date.now()
    if (now - lastAlert.current < ALERT_EVERY) {
      return
    }
    lastAlert.current = now
    setAlerts(count => count + 1)
    if (isAlerting) {
      if (bridge?.chime) {
        bridge.chime()
      } else {
        nudge()
      }
    }
  }, [mistakesSoFar, isLive, isAlerting, bridge])

  const marks = useMemo(() => {
    const marks = new Map<string, WordMark>()
    if (phase === 'done') {
      const put = (word: PracticedWord) => marks.set(printedKey(word), { mark: word.outcome, heard: word.heard, isHelped: word.isShown })
      for (const word of review?.outcomes ?? []) {
        // In an ayah recited again, what is left to go over in it stands instead.
        if (word.outcome === 'ok' || !review?.retries.has(word.ayah)) {
          put(word)
        }
      }
      for (const left of review?.retries.values() ?? []) {
        left.forEach(put)
      }

      return marks
    }
    if (!recital || phase === 'off') {
      heardRight.current = new Set()

      return marks
    }
    const graded = printedGrades(
      words,
      words.map((_, i) => {
        const grade = recital.grades[i]
        if (grade === 'ok') {
          heardRight.current.add(i)
        } else if (grade !== undefined) {
          heardRight.current.delete(i)
        }

        return grade ?? (heardRight.current.has(i) ? 'ok' : undefined)
      }),
    )
    const nextKey = nextAt === undefined ? undefined : printedKey(words[nextAt] as ReciteWord)
    words.forEach((word, i) => {
      const key = printedKey(word)
      const at = graded.get(key)
      // Practising alone, every word is one shown: none is marked for it.
      const isHelped = shown.has(key) && !isQuiet
      if (i === heldAt) {
        marks.set(key, { mark: 'held', isHelped: false })
      } else if (marks.get(key)?.mark === 'held') {
        // One word of two printed as one: waited at as a whole.
      } else if (at) {
        marks.set(key, { mark: isHelped && at.grade === 'missed' ? 'shown' : at.grade, heard: recital.heardAs[at.index], isHelped })
      } else if (!marks.has(key) && (recital.heardSince?.has(i) || (i >= recital.reached && i < (recital.inSight ?? 0)))) {
        // Heard, and graded at the pause.
        marks.set(key, { mark: 'ok', isHelped })
      } else if (!marks.has(key)) {
        marks.set(key, { mark: isQuiet && shown.has(key) ? 'ok' : shown.has(key) || given.has(key) ? 'shown' : 'hidden', isHelped, isNext: key === nextKey })
      }
    })

    return marks
  }, [recital, words, phase, heldAt, shown, given, review, isQuiet, nextAt])

  // A word that showed while its stretch was still being heard, and at the pause turned out
  // not to have been said, has been read all the same: it stays, as a word shown.
  const seen = useRef(new Set<string>())
  useEffect(() => {
    if (!isLive) {
      seen.current = new Set()

      return
    }
    for (const [key, { mark }] of marks) {
      if (mark !== 'hidden' && mark !== 'held') {
        seen.current.add(key)
      }
    }
  }, [marks, isLive])
  useEffect(() => {
    const again = [...marks].flatMap(([key, { mark }]) => ((mark === 'hidden' || mark === 'held') && seen.current.has(key) ? [key] : []))
    if (again.length > 0) {
      show(again)
    }
    // Judged at each careful hearing, not as the marks change between two.
  }, [hearings])

  // Where the reciter has got to: the last word reached, or shown if that is further on.
  const reachedAt = Math.max((recital?.inSight ?? 0) - 1, words.findLastIndex(word => shown.has(printedKey(word))), 0)
  const counts = useMemo(() => countOutcomes(recital ? outcomesOf(words, recital, shown, given) : []), [recital, words, shown, given])

  return {
    phase,
    /** The mic is open, or opening, or hearing the last of it. */
    isBusy: isBusy(phase),
    range,
    meter,
    model,
    error,
    alerts,
    recital,
    counts,
    strays: recital ? notInText(recital).length : 0,
    at: words[reachedAt],
    /** Stopped at a word missed, until it is said or shown. */
    isHeld: heldAt !== undefined,
    review,
    checkModel,
    download,
    start,
    retry,
    reopen,
    kept: bridge?.kept,
    isNotKept,
    /** Whether the review in sight is kept, with its sound. */
    isSaved: review?.recording !== undefined && review.recording === savedAs,
    stop,
    close: giveUp,
    cancel,
    isQuiet,
    /** Whether there is a word left to show. */
    hasNext: nextAt !== undefined,
    showNext,
    showAyah,
    markOf: useCallback((surah: number, ayah: number, position: number) => marks.get(printedKey({ surah, ayah, position })), [marks]),
  }
}

export type ReciteSession = ReturnType<typeof useRecite>

/** What the app says, on a phone, of a mic its owner did not allow. */
const MIC_REFUSED = 'the microphone is not allowed'
export const reciteErrorText = (t: Strings, error: string) => (error.includes(MIC_REFUSED) ? t.reciteMicRefused : error)

export const mistakesOf = ({ counts, extras }: Review) => counts.wrong + counts.missed + extras.length

/** How many ayahs of a review were recited again and set right. */
export const correctedOf = ({ retries }: Review) => [...retries.values()].filter(left => left.length === 0).length

/** While reciting: where the reciter has got to, how it is going, the help to ask for, and finish. */
export function ReciteDock({ recite }: { recite: ReciteSession }) {
  const { t, n, surahName } = useReader()
  const { phase, range, recital, counts, at, isQuiet, hasNext, isHeld } = recite
  if (!recite.isBusy || !range) {
    return null
  }
  const isListening = phase === 'listening' && !isQuiet
  const mistakes = counts.wrong + counts.missed + recite.strays
  // The mic open and nothing heard yet: the moment to begin, said plainly, as words said
  // before it are not heard.
  const isReady = isListening && (recital?.reached ?? 0) === 0 && !isHeld
  const surah = surahName(range.surah)
  const title =
    phase === 'starting'
      ? t.reciteStarting
      : phase === 'finishing'
        ? t.reciteFinishing
        : isReady
          ? t.reciteGo(t.ayahOf(surah, n(range.from)))
          : t.reciteProgress(surah, n(at?.ayah ?? range.from), n(range.to))

  return (
    <div className="dock is-reciting" role="region" aria-label={t.recite}>
      <span className="sr-only" role="status">
        {title} {isHeld ? t.reciteHeld : isQuiet ? '' : mistakes > 0 ? t.reciteMistakes(mistakes, n(mistakes)) : t.reciteNoMistakes}
      </span>
      <div className="dock-status">
        <span className={`recite-mic${isListening ? ' is-live' : ''}${isReady ? ' is-ready' : ''}`} ref={recite.meter} aria-hidden="true">
          {isQuiet ? <MicOff size={18} /> : <Mic size={18} />}
          {recite.alerts > 0 ? <span key={recite.alerts} className="recite-alert" /> : null}
        </span>
        <span className="dock-text">
          <strong>{title}</strong>
          {isHeld ? (
            <span className="recite-hint">{t.reciteHeld}</span>
          ) : isQuiet ? (
            <span>{hasNext ? t.quietHint : t.quietOver}</span>
          ) : (
            <span className="recite-counts">
              <span className={mistakes > 0 ? 'is-wrong' : ''}>{mistakes > 0 ? t.reciteMistakes(mistakes, n(mistakes)) : t.reciteNoMistakes}</span>
            </span>
          )}
        </span>
        <button type="button" className="button is-small dock-finish" onClick={phase === 'starting' ? recite.cancel : recite.stop} disabled={phase === 'finishing'} title={`${t.reciteStop} (R)`} aria-label={t.reciteStop}>
          <Square size={14} aria-hidden="true" />
          {t.finish}
        </button>
      </div>
      <div className="dock-actions">
        <button type="button" className="button is-primary next-word" onClick={recite.showNext} disabled={!hasNext} title={`${t.nextWord} (H)`}>
          <Lightbulb size={22} aria-hidden="true" />
          {t.nextWord}
        </button>
        <button type="button" className="button show-ayah" onClick={recite.showAyah} disabled={!hasNext}>
          <Eye size={19} aria-hidden="true" />
          {t.showAyah}
        </button>
      </div>
    </div>
  )
}

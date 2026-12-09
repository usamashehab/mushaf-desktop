// Reciting from memory: the text hidden from an ayah on, the reciter heard, and each
// word shown as it is reached: right, wrong (with what was heard), or missed.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  followEnd,
  followSoFar,
  followStretch,
  NOT_FOLLOWING,
  notInText,
  reciteIndex,
  recitalOf,
  tally,
  type AyahRef,
  type Following,
  type Recital,
  type ReciteWord,
  type WordGrade,
} from '@mushaf/core'
import { Bell, BellOff, Download, Eye, EyeOff, Mic, RotateCcw, Square, X } from 'lucide-react'

import { useReader } from './context.tsx'
import type { ReaderData, ReciteBridge } from './platform.ts'
import { nudge, wakeSound } from './sound.ts'

// The least time between two alerts, so a run of mistakes sounds once.
const ALERT_EVERY = 2000

export type RecitePhase = 'off' | 'needs-model' | 'downloading' | 'starting' | 'listening' | 'finishing' | 'done'

/** How a word on the page shows while reciting: hidden until reached, then graded. */
export interface WordMark {
  mark: 'hidden' | 'hint' | WordGrade
  /** For a wrong word, what was heard instead. */
  heard?: string | undefined
}

// Where words sharing one printed word disagree, the worse grade shows.
const WORSE: Record<WordGrade, number> = { ok: 0, unclear: 1, missed: 2, wrong: 3 }

const wordKey = (surah: number, ayah: number, position: number) => `${surah}:${ayah}:${position}`

/**
 * A recital, from an ayah to the end of its surah: the mic heard through `bridge`,
 * graded against the Mushaf as it goes.
 */
export function useRecite(bridge: ReciteBridge | undefined, data: ReaderData, isAlerting = true) {
  const [phase, setPhase] = useState<RecitePhase>('off')
  const [from, setFrom] = useState<AyahRef>()
  // What has been heard: each stretch ended by a pause, and the one going on.
  const [following, setFollowing] = useState<Following>(NOT_FOLLOWING)
  // The same, for the mic's events, which come between renders.
  const followingRef = useRef(following)
  // The words heard right so far: while listening, one stays so, rather than hide again for
  // the moment the model takes to hear its stretch again at the pause.
  const heardRight = useRef(new Set<number>())
  const [level, setLevel] = useState(0)
  const [progress, setProgress] = useState<{ bytes: number; total: number }>()
  const [modelSize, setModelSize] = useState(0)
  const [error, setError] = useState<string>()
  const [isHidden, setIsHidden] = useState(true)
  // The mistakes alerted already, by word; how many alerts so far, and when the last was.
  const alerted = useRef(new Set<number>())
  const [alerts, setAlerts] = useState(0)
  const lastAlert = useRef(0)
  const phaseRef = useRef(phase)
  phaseRef.current = phase

  const index = useMemo(() => (data.searchText ? reciteIndex(data.searchText, data.layout) : undefined), [data.searchText, data.layout])
  const words: ReciteWord[] = useMemo(() => {
    if (!from || !index) {
      return []
    }
    const count = data.meta.surahs[from.surah - 1]?.ayahCount ?? from.ayah

    return index.words(from, { surah: from.surah, ayah: count })
  }, [from, index, data.meta])
  const expected = useMemo(() => words.map(word => word.token), [words])
  const expectedRef = useRef(expected)
  expectedRef.current = expected
  const recital: Recital | undefined = useMemo(() => (from ? recitalOf(following, expected) : undefined), [from, following, expected])

  const keep = useCallback((next: Following) => {
    followingRef.current = next
    setFollowing(next)
  }, [])

  useEffect(() => {
    if (!bridge) {
      return
    }
    const stops = [
      bridge.onHeard(text => keep(followStretch(followingRef.current, text, expectedRef.current))),
      ...(bridge.onHearing ? [bridge.onHearing(text => keep(followSoFar(followingRef.current, text, expectedRef.current)))] : []),
      bridge.onLevel(setLevel),
      bridge.onEnded(failure => {
        setLevel(0)
        keep(followEnd(followingRef.current))
        if (failure) {
          setError(failure)
        }
        if (phaseRef.current === 'listening' || phaseRef.current === 'finishing') {
          setPhase('done')
        }
      }),
    ]

    return () => stops.forEach(stop => stop())
  }, [bridge, keep])

  const listen = useCallback(async () => {
    if (!bridge) {
      return
    }
    setPhase('starting')
    try {
      await bridge.start()
      setPhase('listening')
    } catch (failure) {
      setError(String(failure))
      setPhase('done')
    }
  }, [bridge])

  const start = useCallback(
    async (ayah: AyahRef) => {
      if (!bridge || !index || phaseRef.current === 'listening' || phaseRef.current === 'starting' || phaseRef.current === 'finishing') {
        return
      }
      // Started from a click: sound readied now can alert later.
      wakeSound()
      setFrom({ surah: ayah.surah, ayah: ayah.ayah })
      heardRight.current = new Set()
      alerted.current = new Set()
      keep(NOT_FOLLOWING)
      setError(undefined)
      setIsHidden(true)
      try {
        const model = await bridge.model()
        setModelSize(model.size)
        if (!model.ready) {
          setPhase('needs-model')

          return
        }
      } catch (failure) {
        setError(String(failure))
        setPhase('done')

        return
      }
      await listen()
    },
    [bridge, index, listen, keep],
  )

  const download = useCallback(async () => {
    if (!bridge) {
      return
    }
    setPhase('downloading')
    setProgress(undefined)
    try {
      await bridge.download((bytes, total) => setProgress({ bytes, total }))
    } catch (failure) {
      setError(String(failure))
      setPhase('needs-model')

      return
    }
    setError(undefined)
    await listen()
  }, [bridge, listen])

  const stop = useCallback(() => {
    if (phaseRef.current === 'listening') {
      setPhase('finishing')
      void bridge?.stop()
    }
  }, [bridge])

  const close = useCallback(() => {
    if (phaseRef.current === 'listening') {
      void bridge?.stop()
    }
    setPhase('off')
    setFrom(undefined)
    keep(NOT_FOLLOWING)
    setError(undefined)
  }, [bridge, keep])

  // Leaving the reader leaves no mic open.
  useEffect(
    () => () => {
      if (phaseRef.current === 'listening') {
        void bridge?.stop()
      }
    },
    [bridge],
  )

  const isOn = phase !== 'off'
  // Another text heard in place of the next words: the word the reciter should say there,
  // the ayah's first if they strayed at its start, is shown as a hint until they say it.
  const lastStray = recital ? notInText(recital).at(-1) : undefined
  const hintAt = recital && lastStray && lastStray.at >= recital.reached && recital.grades[lastStray.at] === undefined && (phase === 'listening' || phase === 'finishing') ? lastStray.at : undefined
  // A mistake not heard before, while listening: a word wrong or left out, an ayah
  // forgotten, or another said in its place. Each sounds once, quietly.
  useEffect(() => {
    if (!recital || (phase !== 'listening' && phase !== 'finishing')) {
      return
    }
    const fresh = recital.grades.flatMap((grade, i) => ((grade === 'wrong' || grade === 'missed') && !alerted.current.has(i) ? [i] : []))
    const isNewHint = hintAt !== undefined && !alerted.current.has(hintAt)
    if (fresh.length === 0 && !isNewHint) {
      return
    }
    fresh.forEach(i => alerted.current.add(i))
    if (hintAt !== undefined) {
      alerted.current.add(hintAt)
    }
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
  }, [recital, hintAt, phase, isAlerting, bridge])

  const marks = useMemo(() => {
    const marks = new Map<string, WordMark>()
    if (!isOn || !recital || phase === 'needs-model' || phase === 'downloading') {
      heardRight.current = new Set()

      return marks
    }
    words.forEach((word, i) => {
      const key = wordKey(word.surah, word.ayah, word.position)
      const isListening = phase !== 'done'
      const grade = recital.grades[i] ?? (isListening && heardRight.current.has(i) ? 'ok' : undefined)
      if (grade === 'ok') {
        heardRight.current.add(i)
      } else if (grade !== undefined) {
        heardRight.current.delete(i)
      }
      const before = marks.get(key)
      if (grade === undefined) {
        if (i === hintAt && (!before || before.mark === 'hidden')) {
          marks.set(key, { mark: 'hint' })
        } else if (!before && isHidden && isListening) {
          marks.set(key, { mark: 'hidden' })
        }

        return
      }
      if (!before || before.mark === 'hidden' || before.mark === 'hint' || WORSE[grade] > WORSE[before.mark]) {
        marks.set(key, { mark: grade, heard: recital.heardAs[i] })
      }
    })

    return marks
  }, [isOn, recital, words, isHidden, phase, hintAt])

  // Where the reciter has got to: the last word reached, or the first to recite.
  const at = recital && recital.reached > 0 ? words[recital.reached - 1] : words[0]

  return {
    phase,
    isOn,
    from,
    level,
    progress,
    modelSize,
    error,
    isHidden,
    setIsHidden,
    alerts,
    recital,
    words,
    marks,
    at,
    hint: hintAt === undefined ? undefined : words[hintAt],
    start,
    download,
    stop,
    close,
    again: () => from && void start(from),
    markOf: (surah: number, ayah: number, position: number) => marks.get(wordKey(surah, ayah, position)),
  }
}

export type ReciteSession = ReturnType<typeof useRecite>

/** While reciting: where from, how loud the mic is, how it is going, and stop. */
export function ReciteBar({ recite }: { recite: ReciteSession }) {
  const { t, n, surahName, settings, update } = useReader()
  const { phase, from, recital, words, error } = recite
  if (phase === 'off' || !from) {
    return null
  }
  const counts = recital ? tally(recital) : { ok: 0, unclear: 0, wrong: 0, missed: 0, extra: 0, strays: 0 }
  // Words heard that are not in the text: another ayah, say, recited in place of this one.
  const strays = recital ? notInText(recital) : []
  const { hint } = recite
  const place = t.ayahOf(surahName(from.surah), n(from.ayah))
  const megabytes = (bytes: number) => n(Number((bytes / 1048576).toFixed(0)))
  const reachedAyah = recital && recital.reached > 0 ? words[recital.reached - 1] : undefined

  const close = (
    <button type="button" className="icon-button" onClick={recite.close} title={t.close} aria-label={t.close}>
      <X size={16} />
    </button>
  )

  if (phase === 'needs-model' || phase === 'downloading') {
    const share = recite.progress && recite.progress.total > 0 ? recite.progress.bytes / recite.progress.total : 0

    return (
      <div className="recite-bar is-setup" role="region" aria-label={t.recite}>
        <div className="recite-setup">
          <strong>{t.reciteModelTitle}</strong>
          <span>{t.reciteModelHint(megabytes(recite.modelSize))}</span>
          {phase === 'downloading' ? (
            <div className="recite-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
              <span style={{ width: `${share * 100}%` }} />
            </div>
          ) : null}
          {error ? <span className="recite-error">{t.reciteModelFailed}</span> : null}
        </div>
        {phase === 'needs-model' ? (
          <button type="button" className="recite-action" onClick={() => void recite.download()}>
            <Download size={16} />
            {t.download}
          </button>
        ) : (
          <span className="recite-percent">
            {n(Math.round(share * 100))}
            {t.percent}
          </span>
        )}
        {phase === 'needs-model' ? close : null}
      </div>
    )
  }

  if (phase === 'done') {
    return (
      <div className="recite-bar is-done" role="region" aria-label={t.recite}>
        <div className="recite-summary">
          <strong>{error ? t.reciteFailed : reachedAyah ? t.recitedTo(t.ayahOf(surahName(reachedAyah.surah), n(reachedAyah.ayah))) : t.recitedNothing}</strong>
          {error ? (
            <span className="recite-error">{error}</span>
          ) : (
            <span className="recite-counts">
              <span className="is-ok">{t.reciteRight(n(counts.ok))}</span>
              <span className="is-wrong">{t.reciteWrong(n(counts.wrong))}</span>
              <span className="is-missed">{t.reciteMissed(n(counts.missed))}</span>
              {counts.strays > 0 ? <span className="is-wrong">{t.reciteStrays(n(counts.strays))}</span> : null}
              {counts.unclear > 0 ? <span className="is-unclear">{t.reciteUnclear(n(counts.unclear))}</span> : null}
            </span>
          )}
          {!error && strays.length > 0 ? <span className="recite-stray">{t.reciteNotInText(strays.map(run => run.words.join(' ')).join(' … '))}</span> : null}
        </div>
        <button type="button" className="icon-button" onClick={recite.again} title={t.reciteAgain} aria-label={t.reciteAgain}>
          <RotateCcw size={16} />
        </button>
        {close}
      </div>
    )
  }

  const isListening = phase === 'listening'
  // The mic open and nothing heard yet: the moment to begin, said plainly, as words said
  // before it are not heard.
  const isReady = isListening && (recital?.reached ?? 0) === 0 && !hint

  return (
    <div className="recite-bar" role="region" aria-label={t.recite}>
      {recite.alerts > 0 ? <span key={recite.alerts} className="recite-flash" aria-hidden="true" /> : null}
      <span className={`recite-mic${isListening ? ' is-live' : ''}${isReady ? ' is-ready' : ''}`} style={{ ['--level' as string]: recite.level }} aria-hidden="true">
        <Mic size={17} />
        {recite.alerts > 0 ? <span key={recite.alerts} className="recite-alert" /> : null}
      </span>
      <span className="recitation-place">
        <strong>{phase === 'starting' ? t.reciteStarting : phase === 'finishing' ? t.reciteFinishing : isReady ? t.reciteGo(place) : t.recitingFrom(place)}</strong>
        {hint ? (
          <span className="recite-hint">{hint.position === 1 ? t.reciteAyahBegins(hint.token) : t.reciteNextWord(hint.token)}</span>
        ) : (
          <span className="recite-counts">
            <span className="is-ok">{t.reciteRight(n(counts.ok))}</span>
            <span className="is-wrong">{t.reciteMistakes(n(counts.wrong + counts.missed + counts.strays))}</span>
            {counts.unclear > 0 ? <span className="is-unclear">{t.reciteUnclear(n(counts.unclear))}</span> : null}
          </span>
        )}
      </span>
      <button
        type="button"
        className="icon-button"
        onClick={() => update(current => ({ ...current, reciteAlert: !current.reciteAlert }))}
        title={settings.reciteAlert ? t.reciteAlertOff : t.reciteAlertOn}
        aria-pressed={settings.reciteAlert}
      >
        {settings.reciteAlert ? <Bell size={16} /> : <BellOff size={16} />}
      </button>
      <button
        type="button"
        className={`icon-button${recite.isHidden ? '' : ' is-on'}`}
        onClick={() => recite.setIsHidden(!recite.isHidden)}
        title={recite.isHidden ? t.reciteShowText : t.reciteHideText}
        aria-pressed={!recite.isHidden}
      >
        {recite.isHidden ? <Eye size={16} /> : <EyeOff size={16} />}
      </button>
      <button type="button" className="icon-button" onClick={recite.stop} disabled={!isListening} title={`${t.reciteStop} (R)`} aria-label={t.reciteStop}>
        <Square size={15} />
      </button>
    </div>
  )
}

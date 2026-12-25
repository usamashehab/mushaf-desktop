import { useEffect, useMemo, useRef, useState } from 'react'

import { pageOfAyah, printedKey, printedWords, rangeOnPage, toGoOver, type AyahRange, type AyahRef, type Outcome, type PracticedWord } from '@mushaf/core'
import { ArrowLeftRight, Check, Download, Headphones, Mic, MicOff, RotateCcw, Square, Trash2, Volume2 } from 'lucide-react'

import { useReader } from './context.tsx'
import { Toggle } from './controls.tsx'
import type { Strings } from './i18n.ts'
import { RangePicker } from './RangePicker.tsx'
import type { ReciteSession, Review } from './Recite.tsx'
import { fromKept, useTakes } from './takes.ts'

const MEGABYTE = 1_048_576
/** How many recitals the app keeps, the last ones. */
const MOST_KEPT = 20

/** What the app says, on a phone, of a mic its owner did not allow. */
const MIC_REFUSED = 'the microphone is not allowed'
const errorText = (t: Strings, error: string) => (error.includes(MIC_REFUSED) ? t.reciteMicRefused : error)

interface SetupProps {
  recite: ReciteSession
  /** The ayah to begin from: the one picked, or the first on the page. */
  from: AyahRef
  onStart: (range: AyahRange, isQuiet?: boolean) => void
  /** Goes over a recital kept before, at its page. */
  onOpenKept: (review: Review) => void
  /** Whether the app can hear a recital here; without, the reciter practises alone. */
  canHear: boolean
}

/** What to recite and how, the speech model if it is not here yet, and start. */
function ReciteSetup({ recite, from, onStart, onOpenKept, canHear }: SetupProps) {
  const { data, t, n, settings, update } = useReader()
  const { model, error, checkModel } = recite
  const { surah, ayah } = from
  const rangeFrom = (at: AyahRef) => rangeOnPage(data.layout, pageOfAyah(data.meta, at) ?? 1, at)
  // After a recital that would not begin, the range it was for; else from the ayah asked for.
  const [range, setRange] = useState(() => (error && recite.range) || rangeFrom(from))
  // Another ayah picked while this is open is where to begin now.
  const begunFrom = useRef(`${surah}:${ayah}`)
  useEffect(() => {
    if (begunFrom.current !== `${surah}:${ayah}`) {
      begunFrom.current = `${surah}:${ayah}`
      setRange(rangeFrom({ surah, ayah }))
    }
  }, [surah, ayah])
  useEffect(() => void (canHear && checkModel()), [canHear, checkModel])
  const isDownloading = model?.progress !== undefined
  const percent = Math.round((model?.progress ?? 0) * 100)

  return (
    <div className="panel-list panel-form">
      <p className="settings-hint">{t.reciteHow}</p>
      <RangePicker range={range} onChange={setRange} />
      {canHear ? <Toggle label={t.reciteAlertShort} on={settings.reciteAlert} onChange={reciteAlert => update(current => ({ ...current, reciteAlert }))} /> : null}
      <Toggle label={t.reciteFirstWords} on={settings.reciteFirstWords} onChange={reciteFirstWords => update(current => ({ ...current, reciteFirstWords }))} />
      {canHear && recite.kept ? (
        <div>
          <Toggle label={t.reciteKeep} on={settings.reciteKeep} onChange={reciteKeep => update(current => ({ ...current, reciteKeep }))} />
          <p className="settings-hint">{t.reciteKeepHint(n(MOST_KEPT))}</p>
        </div>
      ) : null}
      {error ? (
        <p className="recite-error" role="alert">
          <strong>{t.reciteFailed}</strong> {errorText(t, error)}
        </p>
      ) : null}
      {!canHear ? null : model && !model.isReady ? (
        <div className="recite-model">
          <strong>{t.reciteModelTitle}</strong>
          <p>{t.reciteModelHint(n(Math.round(model.size / MEGABYTE)))}</p>
          {isDownloading ? (
            <div className="recite-progress" role="progressbar" aria-label={t.reciteDownloading} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <span style={{ width: `${percent}%` }} />
            </div>
          ) : null}
          {model.hasFailed ? <p className="recite-error">{t.reciteModelFailed}</p> : null}
          <button type="button" className="button is-primary is-wide" disabled={isDownloading} onClick={() => void recite.download()}>
            <Download size={18} aria-hidden="true" />
            {isDownloading ? `${t.reciteDownloading} ${n(percent)}${t.percent}` : t.download}
          </button>
        </div>
      ) : (
        <button type="button" className="button is-primary is-wide" disabled={!model} autoFocus onClick={() => onStart(range)}>
          <Mic size={18} aria-hidden="true" />
          {t.reciteStart}
        </button>
      )}
      <div className="recite-quiet">
        <button type="button" className={`button is-wide${canHear ? '' : ' is-primary'}`} onClick={() => onStart(range, true)}>
          <MicOff size={18} aria-hidden="true" />
          {t.quietStart}
        </button>
        <p className="settings-hint">{t.quietNote}</p>
      </div>
      {recite.kept ? <KeptList recite={recite} onOpen={onOpenKept} /> : null}
    </div>
  )
}

/** The recitals kept, the last first: to go over again, or delete. */
function KeptList({ recite: { kept }, onOpen }: { recite: ReciteSession; onOpen: (review: Review) => void }) {
  const { t, n, surahName, settings } = useReader()
  const [recitals, setRecitals] = useState<{ id: string; review: Review }[]>([])
  // Deleting asks once more, in its own place.
  const [asked, setAsked] = useState<string>()
  const [hasFailed, setHasFailed] = useState(false)
  useEffect(() => {
    let isHere = true
    kept?.list().then(
      all => isHere && setRecitals(all.flatMap(({ id, review }) => fromKept(id, review) ?? []).map(review => ({ id: review.recording as string, review }))),
      () => {},
    )

    return () => {
      isHere = false
    }
  }, [kept])
  if (recitals.length === 0) {
    return null
  }
  const when = new Intl.DateTimeFormat(settings.language === 'ar' ? 'ar-EG' : 'en', { dateStyle: 'medium', timeStyle: 'short' })
  // Gone from the list once it is gone from the device, not before.
  const remove = async (id: string) => {
    setHasFailed(false)
    try {
      await kept?.remove(id)
      setRecitals(current => current.filter(one => one.id !== id))
    } catch {
      setAsked(undefined)
      setHasFailed(true)
    }
  }

  return (
    <section aria-label={t.keptRecitals}>
      <h3 className="review-title">{t.keptRecitals}</h3>
      {recitals.map(({ id, review }) => {
        const { range, reached, counts, extras } = review
        const mistakes = counts.wrong + counts.missed + extras.length

        return (
          <div key={id} className="kept-recital">
            <button type="button" className="kept-open" onClick={() => onOpen(review)}>
              <strong>{t.reciteReached(surahName(range.surah), n(range.from), n(reached?.ayah ?? range.from))}</strong>
              <span>
                {when.format(new Date(Number(id)))}
                {t.between}
                {mistakes > 0 ? t.reciteMistakes(n(mistakes)) : t.reciteNoMistakes}
              </span>
            </button>
            {asked === id ? (
              <button type="button" className="button is-small is-sure" autoFocus onBlur={() => setAsked(undefined)} onClick={() => void remove(id)}>
                {t.deleteSurely}
              </button>
            ) : (
              <button type="button" className="icon-button" onClick={() => setAsked(id)} title={t.deleteRecital} aria-label={t.deleteRecital}>
                <Trash2 size={18} />
              </button>
            )}
          </div>
        )
      })}
      {hasFailed ? <p className="recite-error" role="alert">{t.deleteFailed}</p> : null}
    </section>
  )
}

const outcomeLabel = (t: Strings, outcome: Outcome) =>
  ({ ok: '', shown: t.issueHinted, unclear: t.issueUnclear, missed: t.issueMissed, wrong: t.issueWrong })[outcome]

interface ReviewProps {
  recite: ReciteSession
  review: Review
  /** Shows an ayah on its page. */
  onShow: (ayah: AyahRef) => void
  /** Hears one ayah from a reciter; nothing where there is no library. */
  onListen: ((ayah: AyahRef) => void) | undefined
  listeningTo: AyahRef | undefined
  /** Stops the reciter. */
  onQuiet: () => void
  onRetry: (ayah: AyahRef) => void
  /** The ayah last shown on its page from here, to come back to. */
  lastShown: AyahRef | undefined
  onAgain: () => void
  onNewRange: () => void
  onDone: () => void
}

/** How a recital went: its counts, and each ayah to go over, with what was heard in it. */
function ReciteReview({ recite, review, onShow, onListen, listeningTo, onQuiet, onRetry, lastShown, onAgain, onNewRange, onDone }: ReviewProps) {
  const { data, t, n, surahName } = useReader()
  const last = useRef<HTMLElement>(null)
  useEffect(() => last.current?.scrollIntoView({ block: 'center' }), [])
  const texts = useMemo(() => printedWords(data.layout), [data.layout])
  const { counts, extras, reached, range } = review
  const issues = toGoOver(review.outcomes)
  const takes = useTakes(recite.kept, review)
  // Those with nothing to go over: there to be heard all the same.
  const others = [...review.takes.keys()].filter(ayah => takes.has(ayah) && !issues.some(issue => issue.ayah === ayah)).sort((a, b) => a - b)
  const surah = surahName(range.surah)
  const tiles: [string, string, number][] = [
    ['is-ok', t.reciteRight(n(counts.ok)), counts.ok],
    ['is-wrong', t.reciteWrong(n(counts.wrong)), counts.wrong],
    ['is-wrong', t.reciteMissed(n(counts.missed)), counts.missed],
    ['is-wrong', t.reciteStrays(n(extras.length)), extras.length],
    ['is-shown', t.reciteHinted(n(counts.shown)), counts.shown],
    ['is-unclear', t.reciteUnclear(n(counts.unclear)), counts.unclear],
  ]
  const word = (one: PracticedWord) => (
    <li key={printedKey(one)} className={`issue-word is-${one.outcome}`}>
      <span className="issue-text" dir="rtl" lang="ar">
        {texts.get(printedKey(one))}
      </span>
      <span className="issue-kind">{outcomeLabel(t, one.outcome)}</span>
      {one.isShown && one.outcome !== 'shown' ? <span className="issue-kind is-shown">{t.issueHinted}</span> : null}
      {one.heard && one.outcome !== 'shown' ? <span className="issue-heard">{t.reciteHeardAs(one.heard)}</span> : null}
    </li>
  )

  // The reciter's own voice, the reciter's they learn from, and the one after the other.
  const sounds = (ayah: AyahRef) => {
    const isListening = listeningTo?.surah === ayah.surah && listeningTo.ayah === ayah.ayah
    const isMine = takes.playing === ayah.ayah
    const play = (onEnd?: () => void) => {
      onQuiet()
      void takes.play(ayah, onEnd)
    }

    return (
      <>
        {takes.has(ayah.ayah) ? (
          <button type="button" className="button is-small" onClick={() => (isMine ? takes.stop() : play())} aria-pressed={isMine} aria-label={isMine ? t.stopMyVoice : t.myVoice}>
            {isMine ? <Square size={14} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
            {/* The same words as it plays: longer ones would move the buttons beside it. */}
            {t.myVoice}
          </button>
        ) : null}
        {onListen ? (
          <button
            type="button"
            className="button is-small"
            onClick={() => {
              takes.stop()
              if (isListening) {
                onQuiet()
              } else {
                onListen(ayah)
              }
            }}
            aria-pressed={isListening}
          >
            {isListening ? <Square size={14} aria-hidden="true" /> : <Headphones size={15} aria-hidden="true" />}
            {isListening ? t.stopRecitation : t.listenToAyah}
          </button>
        ) : null}
        {onListen && takes.has(ayah.ayah) ? (
          <button type="button" className="button is-small" onClick={() => play(() => onListen(ayah))}>
            <ArrowLeftRight size={15} aria-hidden="true" />
            {t.compareVoices}
          </button>
        ) : null}
      </>
    )
  }

  return (
    <>
      <div className="panel-list panel-form">
        <div className="review-head">
          <strong>{reached ? t.reciteReached(surah, n(range.from), n(reached.ayah)) : extras.length > 0 ? t.reciteElsewhere : t.recitedNothing}</strong>
          {recite.error ? <p className="recite-error">{errorText(t, recite.error)}</p> : null}
          {recite.isNotKept ? <p className="recite-error" role="alert">{t.notKept}</p> : null}
          {reached ? (
            <div className="recite-counts">
              {tiles.map(([className, label, count], i) => (i === 0 || count > 0 ? <span key={label} className={className}>{label}</span> : null))}
            </div>
          ) : null}
        </div>
        {reached && !recite.error && issues.length === 0 && extras.length === 0 ? (
          <p className="review-flawless">{review.isComplete ? t.reciteFlawless : t.reciteCleanSoFar}</p>
        ) : null}
        {extras.length > 0 ? <p className="recite-stray">{t.reciteNotInText(extras.join(' … '))}</p> : null}
        {issues.length > 0 ? <h3 className="review-title">{t.reciteToReview}</h3> : null}
        {issues.map(issue => {
          const left = review.retries.get(issue.ayah)

          return (
            <section key={issue.ayah} ref={lastShown?.ayah === issue.ayah ? last : undefined} className="issue">
              <button type="button" className="issue-place" onClick={() => onShow(issue)}>
                {t.ayahOf(surah, n(issue.ayah))}
              </button>
              {left?.length === 0 ? (
                <p className="issue-fixed">
                  <Check size={16} aria-hidden="true" /> {t.retryRight}
                </p>
              ) : (
                <ul>{(left ?? issue.words).map(word)}</ul>
              )}
              <div className="issue-actions" role="group" aria-label={t.ayahOf(surah, n(issue.ayah))}>
                {sounds(issue)}
                <button type="button" className="button is-small" onClick={() => onRetry(issue)}>
                  <RotateCcw size={14} aria-hidden="true" />
                  {t.retryAyah}
                </button>
              </div>
            </section>
          )
        })}
        {takes.hasFailed ? <p className="recite-error" role="alert">{t.soundFailed}</p> : null}
        {others.length > 0 ? (
          <section aria-label={t.otherAyahs}>
            <h3 className="review-title">{issues.length > 0 ? t.otherAyahs : t.myVoice}</h3>
            {others.map(ayah => (
              <div key={ayah} className="other-ayah">
                <button type="button" className="issue-place" onClick={() => onShow({ surah: range.surah, ayah })}>
                  {t.ayahOf(surah, n(ayah))}
                </button>
                <div className="issue-actions" role="group" aria-label={t.ayahOf(surah, n(ayah))}>
                  {sounds({ surah: range.surah, ayah })}
                </div>
              </div>
            ))}
          </section>
        ) : null}
      </div>
      <div className="panel-foot">
        <button type="button" className="button" onClick={onAgain}>
          {t.reciteAgainAll}
        </button>
        <button type="button" className="button" onClick={onNewRange}>
          {t.reciteNewRange}
        </button>
        <button type="button" className="button is-primary" onClick={onDone}>
          {t.done}
        </button>
      </div>
    </>
  )
}

/** In the dock's place while a review is put aside, to look at the page: back to it, or done. */
export function ReviewStrip({ review, onOpen, onDone }: { review: Review; onOpen: () => void; onDone: () => void }) {
  const { t, n } = useReader()
  const mistakes = review.counts.wrong + review.counts.missed + review.extras.length

  return (
    <div className="dock is-review" role="region" aria-label={t.reciteReview}>
      <span className="dock-text">
        <strong>{t.reciteReview}</strong>
        <span className="recite-counts">
          <span className={mistakes > 0 ? 'is-wrong' : ''}>{mistakes > 0 ? t.reciteMistakes(n(mistakes)) : t.reciteNoMistakes}</span>
        </span>
      </span>
      <button type="button" className="button is-primary" onClick={onOpen}>
        {t.reciteOpenReview}
      </button>
      <button type="button" className="button" onClick={onDone}>
        {t.done}
      </button>
    </div>
  )
}

type RecitePanelProps = Omit<ReviewProps, 'review' | 'onAgain'> & SetupProps & { canPractise: boolean }

/** Reciting from memory, before and after: what to recite, then how it went. */
export function RecitePanel({ canPractise, canHear, from, onStart, onOpenKept, ...rest }: RecitePanelProps) {
  const { t } = useReader()
  const { recite } = rest
  if (!canPractise) {
    return (
      <div className="panel-list panel-empty">
        <strong>{t.reciteTitle}</strong>
        <span>{t.reciteOnlyInApp}</span>
      </div>
    )
  }
  const { review } = recite

  return review && recite.phase === 'done' ? (
    <ReciteReview {...rest} review={review} onAgain={() => onStart(review.range)} />
  ) : (
    <ReciteSetup recite={recite} from={from} onStart={onStart} onOpenKept={onOpenKept} canHear={canHear} />
  )
}

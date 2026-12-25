import { useEffect, useMemo, useRef, useState } from 'react'

import { printedKey, printedWords, toGoOver, type AyahRef, type Outcome, type PracticedWord } from '@mushaf/core'
import { ArrowLeftRight, BookOpen, Check, ChevronDown, Headphones, RotateCcw, Square, Volume2 } from 'lucide-react'

import { useReader } from './context.tsx'
import { bringUp } from './controls.tsx'
import type { Strings } from './i18n.ts'
import { correctedOf, mistakesOf, reciteErrorText, type ReciteSession, type Review } from './Recite.tsx'
import { useTakes } from './takes.ts'

const outcomeLabel = (t: Strings, outcome: Outcome) =>
  ({ ok: '', shown: t.issueHinted, unclear: t.issueUnclear, missed: t.issueMissed, wrong: t.issueWrong })[outcome]

/** Words of an ayah in runs: those after one another that went the same way are told of as one. */
function inRuns(words: PracticedWord[]): PracticedWord[][] {
  const runs: PracticedWord[][] = []
  for (const word of words) {
    const run = runs.at(-1)
    const last = run?.at(-1)
    if (run && last && word.position - last.position <= 1 && word.outcome === last.outcome && word.isShown === last.isShown) {
      run.push(word)
    } else {
      runs.push([word])
    }
  }

  return runs
}

export interface ReviewProps {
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
  onDone: () => void
}

/** How a recital went: in a line, then a row for each ayah, those to go over first. */
export function ReciteReview({ recite, review, onShow, onListen, listeningTo, onQuiet, onRetry, lastShown, onAgain, onDone }: ReviewProps) {
  const { data, t, n, surahName } = useReader()
  const texts = useMemo(() => printedWords(data.layout), [data.layout])
  const { counts, extras, reached, range } = review
  const issues = useMemo(() => toGoOver(review.outcomes), [review.outcomes])
  const takes = useTakes(recite.kept, review)
  // Those with nothing to go over: there to be heard all the same.
  const others = [...review.takes.keys()].filter(ayah => takes.has(ayah) && !issues.some(issue => issue.ayah === ayah)).sort((a, b) => a - b)
  const surah = surahName(range.surah)
  // One ayah open at a time: the one come back to, or the first to go over.
  const [open, setOpen] = useState(lastShown?.ayah ?? issues[0]?.ayah)
  const [isRestOpen, setIsRestOpen] = useState(issues.length === 0 || others.includes(lastShown?.ayah ?? 0))
  const last = useRef<HTMLElement>(null)
  useEffect(() => bringUp(last.current), [])
  const verdict: [string, string, number][] = [
    ['is-ok', t.reciteRight(counts.ok, n(counts.ok)), counts.ok],
    ['is-wrong', t.reciteWrong(counts.wrong, n(counts.wrong)), counts.wrong],
    ['is-wrong', t.reciteMissed(counts.missed, n(counts.missed)), counts.missed],
    ['is-wrong', t.reciteStrays(n(extras.length)), extras.length],
    ['is-shown', t.reciteHinted(counts.shown, n(counts.shown)), counts.shown],
    ['is-unclear', t.reciteUnclear(counts.unclear, n(counts.unclear)), counts.unclear],
  ]
  const corrected = correctedOf(review)
  const textOf = (word: PracticedWord) => texts.get(printedKey(word))

  const row = (ayah: number, words: PracticedWord[] | undefined) => {
    const at = { surah: range.surah, ayah }
    const isOpen = open === ayah
    const isMine = takes.playing === ayah
    const isListening = listeningTo?.surah === at.surah && listeningTo.ayah === ayah
    const place = t.ayahOf(surah, n(ayah))
    const heard = isOpen ? (words ?? []).filter(word => word.heard && word.outcome !== 'shown') : []
    const play = (onEnd?: () => void) => {
      onQuiet()
      void takes.play(at, onEnd)
    }

    return (
      <section key={ayah} ref={lastShown?.ayah === ayah ? last : undefined} className="review-ayah" aria-label={place}>
        <div className="review-row">
          <button type="button" className="review-open" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? undefined : ayah)}>
            <span className="review-number">
              <span className="sr-only">{surah} </span>
              {n(ayah)}
            </span>
            <span className="review-words">
              {words === undefined ? (
                <span className="review-start" dir="rtl" lang="ar">
                  {review.outcomes.filter(word => word.ayah === ayah).slice(0, 8).map(textOf).join(' ')}
                </span>
              ) : words.length === 0 ? (
                <span className="issue-fixed">
                  <Check size={16} aria-hidden="true" /> {t.retryRight}
                </span>
              ) : (
                inRuns(words).map(run => {
                  const { outcome, isShown } = run[0] as PracticedWord

                  return (
                    <span key={printedKey(run[0] as PracticedWord)} className={`issue-word is-${outcome}`}>
                      <span className="issue-text" dir="rtl" lang="ar">
                        {run.map(textOf).join(' ')}
                      </span>
                      <span className="issue-kind">{outcomeLabel(t, outcome)}</span>
                      {isShown && outcome !== 'shown' ? <span className="issue-kind is-shown">{t.issueHinted}</span> : null}
                    </span>
                  )
                })
              )}
            </span>
            <ChevronDown className="disclosure" size={18} aria-hidden="true" />
          </button>
          {takes.has(ayah) ? (
            <button type="button" className="button is-small" onClick={() => (isMine ? takes.stop() : play())} aria-pressed={isMine} aria-label={isMine ? t.stopMyVoice : t.myVoice}>
              {isMine ? <Square size={14} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
              {/* The same words as it plays: longer ones would move the row beside it. */}
              {t.myVoice}
            </button>
          ) : null}
        </div>
        {isOpen ? (
          <div className="review-more">
            {heard.map(word => (
              <p key={printedKey(word)} className="issue-heard">
                {t.reciteHeardAs(word.heard ?? '')}
              </p>
            ))}
            <div className="review-actions" role="group" aria-label={place}>
              {onListen && takes.has(ayah) ? (
                <button type="button" className="button is-small" onClick={() => play(() => onListen(at))}>
                  <ArrowLeftRight size={15} aria-hidden="true" />
                  {t.compareVoices}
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
                      onListen(at)
                    }
                  }}
                  aria-pressed={isListening}
                >
                  {isListening ? <Square size={14} aria-hidden="true" /> : <Headphones size={15} aria-hidden="true" />}
                  {isListening ? t.stopRecitation : t.listenToAyah}
                </button>
              ) : null}
              {words === undefined ? null : (
                <button type="button" className="button is-small" onClick={() => onRetry(at)}>
                  <RotateCcw size={14} aria-hidden="true" />
                  {t.retryAyah}
                </button>
              )}
              <button type="button" className="button is-small" onClick={() => onShow(at)}>
                <BookOpen size={15} aria-hidden="true" />
                {t.showInMushaf}
              </button>
            </div>
          </div>
        ) : null}
      </section>
    )
  }

  return (
    <>
      <div className="panel-list panel-form">
        <div className="review-head">
          <strong>{reached ? t.reciteReached(surah, n(range.from), n(reached.ayah)) : extras.length > 0 ? t.reciteElsewhere : t.recitedNothing}</strong>
          {recite.error ? <p className="recite-error">{reciteErrorText(t, recite.error)}</p> : null}
          {recite.isNotKept ? <p className="recite-error" role="alert">{t.notKept}</p> : null}
          {reached ? (
            <div className="recite-counts">
              {verdict.map(([className, label, count], i) => (i === 0 || count > 0 ? <span key={label} className={className}>{label}</span> : null))}
              {corrected > 0 ? <span className="is-ok">{t.reciteCorrected(corrected, n(corrected))}</span> : null}
            </div>
          ) : null}
        </div>
        {reached && !recite.error && issues.length === 0 && extras.length === 0 ? (
          <p className="review-flawless">{review.isComplete ? t.reciteFlawless : t.reciteCleanSoFar}</p>
        ) : null}
        {extras.length > 0 ? <p className="recite-stray">{t.reciteNotInText(extras.join(' … '))}</p> : null}
        {takes.hasFailed ? <p className="recite-error" role="alert">{t.soundFailed}</p> : null}
        {issues.length > 0 ? (
          <div className="review-list">
            <h3 className="review-title">{t.reciteToReview}</h3>
            {issues.map(issue => row(issue.ayah, review.retries.get(issue.ayah) ?? issue.words))}
          </div>
        ) : null}
        {others.length > 0 ? (
          <div className="review-list">
            {issues.length > 0 ? (
              <button type="button" className="disclosure-row" aria-expanded={isRestOpen} onClick={event => {
                  setIsRestOpen(!isRestOpen)
                  bringUp(event.currentTarget)
                }}
              >
                <span>{t.otherAyahs(n(others.length))}</span>
                <ChevronDown className="disclosure" size={18} aria-hidden="true" />
              </button>
            ) : null}
            {isRestOpen ? others.map(ayah => row(ayah, undefined)) : null}
          </div>
        ) : null}
      </div>
      <div className="panel-foot">
        <button type="button" className="button" onClick={onAgain}>
          {t.reciteAgainAll}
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
  const mistakes = mistakesOf(review)

  return (
    <div className="dock is-review" role="region" aria-label={t.reciteReview}>
      <span className="dock-text">
        <strong>{t.reciteReview}</strong>
        <span className="recite-counts">
          <span className={mistakes > 0 ? 'is-wrong' : ''}>{mistakes > 0 ? t.reciteMistakes(mistakes, n(mistakes)) : t.reciteNoMistakes}</span>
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

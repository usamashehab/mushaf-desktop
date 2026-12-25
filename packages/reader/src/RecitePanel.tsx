import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

import { pageOfAyah, rangeOnPage, type AyahRange, type AyahRef } from '@mushaf/core'
import { ChevronDown, Download, Mic, MicOff } from 'lucide-react'

import { useReader } from './context.tsx'
import { bringUp, Toggle } from './controls.tsx'
import { KeptRecitals, type KeptSession } from './KeptRecitals.tsx'
import { RangePicker } from './RangePicker.tsx'
import { reciteErrorText, type ReciteSession, type Review } from './Recite.tsx'
import { ReciteReview, type ReviewProps } from './ReciteReview.tsx'

const MEGABYTE = 1_048_576
/** How many recitals the app keeps, the last ones. */
const MOST_KEPT = 20

export type ReciteTab = 'new' | 'kept'

/** At the head of the panel: a recital to begin, or those kept. */
export function ReciteTabs({ tab, onTab, count }: { tab: ReciteTab; onTab: (tab: ReciteTab) => void; count: number }) {
  const { t, n } = useReader()
  const list = useRef<HTMLDivElement>(null)
  // The arrows go from one to the other, and do not turn the page meanwhile.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    onTab(tab === 'new' ? 'kept' : 'new')
    list.current?.querySelector<HTMLElement>('[aria-selected="false"]')?.focus()
  }
  const labels: [ReciteTab, string][] = [
    ['new', t.reciteNew],
    ['kept', `${t.keptRecitals}${count > 0 ? ` (${n(count)})` : ''}`],
  ]

  return (
    <div ref={list} className="panel-tabs" role="tablist" onKeyDown={onKeyDown}>
      {labels.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => onTab(id)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/** What a recital is set up as, while its panel is open: another tab looked at does not lose it. */
function useSetup(recite: ReciteSession, from: AyahRef) {
  const { data } = useReader()
  const { surah, ayah } = from
  const rangeFrom = (at: AyahRef) => rangeOnPage(data.layout, pageOfAyah(data.meta, at) ?? 1, at)
  // After a recital that would not begin, the range it was for; else from the ayah asked for.
  const [range, setRange] = useState(() => (recite.error && recite.range) || rangeFrom(from))
  // Another ayah picked while this is open is where to begin now.
  const begunFrom = useRef(`${surah}:${ayah}`)
  useEffect(() => {
    if (begunFrom.current !== `${surah}:${ayah}`) {
      begunFrom.current = `${surah}:${ayah}`
      setRange(rangeFrom({ surah, ayah }))
    }
  }, [surah, ayah])
  const [isOptionsOpen, setIsOptionsOpen] = useState(false)

  return { range, setRange, isOptionsOpen, setIsOptionsOpen }
}

type Setup = ReturnType<typeof useSetup>

interface SetupProps {
  recite: ReciteSession
  setup: Setup
  onStart: (range: AyahRange, isQuiet?: boolean) => void
  /** Whether the app can hear a recital here; without, the reciter practises alone. */
  canHear: boolean
}

/** What to recite, its options folded away, the speech model if it is not here yet, and start. */
function ReciteSetup({ recite, setup, onStart, canHear }: SetupProps) {
  const { t, n, settings, update } = useReader()
  const { model, error, checkModel } = recite
  const { range, setRange, isOptionsOpen, setIsOptionsOpen } = setup
  useEffect(() => void (canHear && checkModel()), [canHear, checkModel])
  const canKeep = canHear && recite.kept !== undefined
  const isMissing = canHear && model !== undefined && !model.isReady
  const isDownloading = model?.progress !== undefined
  const percent = Math.round((model?.progress ?? 0) * 100)

  return (
    <>
      <div className="panel-list panel-form">
        <RangePicker range={range} onChange={setRange} />
        <div className="recite-options">
          <button type="button" className="disclosure-row" aria-expanded={isOptionsOpen} onClick={event => {
              setIsOptionsOpen(!isOptionsOpen)
              bringUp(event.currentTarget)
            }}
          >
            <span>{t.reciteOptions}</span>
            {canKeep ? <span className="disclosure-note">{settings.reciteKeep ? t.keepingOn : t.keepingOff}</span> : null}
            <ChevronDown className="disclosure" size={18} aria-hidden="true" />
          </button>
          {isOptionsOpen ? (
            <div className="recite-switches">
              {canHear ? <Toggle label={t.reciteAlertShort} on={settings.reciteAlert} onChange={reciteAlert => update(current => ({ ...current, reciteAlert }))} /> : null}
              <Toggle label={t.reciteFirstWords} on={settings.reciteFirstWords} onChange={reciteFirstWords => update(current => ({ ...current, reciteFirstWords }))} />
              {canKeep ? (
                <>
                  <Toggle label={t.reciteKeep} on={settings.reciteKeep} onChange={reciteKeep => update(current => ({ ...current, reciteKeep }))} />
                  <p className="settings-hint">{t.reciteKeepHint(n(MOST_KEPT))}</p>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        {error ? (
          <p className="recite-error" role="alert">
            <strong>{t.reciteFailed}</strong> {reciteErrorText(t, error)}
          </p>
        ) : null}
        {isMissing ? (
          <div className="recite-model">
            <strong>{t.reciteModelTitle}</strong>
            <p>{t.reciteModelHint(n(Math.round(model.size / MEGABYTE)))}</p>
            {isDownloading ? (
              <div className="recite-progress" role="progressbar" aria-label={t.reciteDownloading} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                <span style={{ width: `${percent}%` }} />
              </div>
            ) : null}
            {model.hasFailed ? <p className="recite-error">{t.reciteModelFailed}</p> : null}
          </div>
        ) : null}
      </div>
      <div className="panel-foot is-stacked">
        {!canHear ? null : isMissing ? (
          <button type="button" className="button is-primary is-wide" disabled={isDownloading} onClick={() => void recite.download()}>
            <Download size={18} aria-hidden="true" />
            {isDownloading ? `${t.reciteDownloading} ${n(percent)}${t.percent}` : t.download}
          </button>
        ) : (
          <button type="button" className="button is-primary is-wide" disabled={!model} autoFocus onClick={() => onStart(range)}>
            <Mic size={18} aria-hidden="true" />
            {t.reciteStart}
          </button>
        )}
        <button type="button" className={canHear ? 'text-button' : 'button is-wide is-primary'} onClick={() => onStart(range, true)}>
          <MicOff size={16} aria-hidden="true" />
          {t.quietStart}
        </button>
      </div>
    </>
  )
}

type RecitePanelProps = Omit<ReviewProps, 'review' | 'onAgain'> &
  Omit<SetupProps, 'setup'> & {
    canPractise: boolean
    /** The ayah to begin from: the one picked, or the first on the page. */
    from: AyahRef
    tab: ReciteTab
    kept: KeptSession
    /** Goes over a recital kept before, at its page. */
    onOpenKept: (review: Review) => void
  }

/** Reciting from memory, before and after: what to recite, then how it went; and the recitals kept. */
export function RecitePanel({ canPractise, canHear, from, onStart, tab, kept, onOpenKept, ...rest }: RecitePanelProps) {
  const { t } = useReader()
  const { recite } = rest
  const setup = useSetup(recite, from)
  // The one last opened of those kept, to come back to.
  const [lastOpened, setLastOpened] = useState<string>()
  if (!canPractise) {
    return (
      <div className="panel-list panel-empty">
        <strong>{t.reciteTitle}</strong>
        <span>{t.reciteOnlyInApp}</span>
      </div>
    )
  }
  const { review } = recite
  if (review && recite.phase === 'done') {
    return <ReciteReview key={review.recording} {...rest} review={review} onAgain={() => onStart(review.range)} />
  }

  return tab === 'kept' && recite.kept ? (
    <KeptRecitals
      kept={kept}
      lastOpened={lastOpened}
      onOpen={review => {
        setLastOpened(review.recording)
        onOpenKept(review)
      }}
    />
  ) : (
    <ReciteSetup recite={recite} setup={setup} onStart={onStart} canHear={canHear} />
  )
}

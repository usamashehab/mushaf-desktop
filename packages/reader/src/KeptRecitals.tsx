import { useCallback, useEffect, useRef, useState } from 'react'

import { Trash2 } from 'lucide-react'

import { useReader } from './context.tsx'
import { bringUp } from './controls.tsx'
import type { KeptRecitals as KeptBridge } from './platform.ts'
import { correctedOf, mistakesOf, type Review } from './Recite.tsx'
import { fromKept } from './takes.ts'

interface KeptRecital {
  id: string
  review: Review
}

/** The recitals kept on the device, the last first; read again each time they are to be seen. */
export function useKeptRecitals(kept: KeptBridge | undefined, isSeen: boolean) {
  const [recitals, setRecitals] = useState<KeptRecital[]>()
  useEffect(() => {
    if (!kept || !isSeen) {
      return
    }
    let isHere = true
    kept.list().then(
      all => isHere && setRecitals(all.flatMap(({ id, review }) => fromKept(id, review) ?? []).map(review => ({ id: review.recording as string, review }))),
      () => isHere && setRecitals([]),
    )

    return () => {
      isHere = false
    }
  }, [kept, isSeen])
  // Gone from the list once it is gone from the device, not before.
  const remove = useCallback(
    async (id: string) => {
      await kept?.remove(id)
      setRecitals(current => current?.filter(one => one.id !== id))
    },
    [kept],
  )

  return { recitals, remove }
}

export type KeptSession = ReturnType<typeof useKeptRecitals>

interface KeptProps {
  kept: KeptSession
  onOpen: (review: Review) => void
  /** The one last opened from here, to come back to. */
  lastOpened: string | undefined
}

/** The recitals kept: each to go over again, or delete. */
export function KeptRecitals({ kept: { recitals, remove }, onOpen, lastOpened }: KeptProps) {
  const { t, n, surahName, settings } = useReader()
  // Deleting asks once more, in its own place.
  const [asked, setAsked] = useState<string>()
  const [hasFailed, setHasFailed] = useState(false)
  const last = useRef<HTMLButtonElement>(null)
  const isHere = recitals !== undefined
  useEffect(() => {
    bringUp(last.current)
    last.current?.focus({ preventScroll: true })
  }, [isHere])
  if (!recitals) {
    return <div className="panel-list" />
  }
  if (recitals.length === 0) {
    return (
      <div className="panel-list panel-empty">
        <strong>{t.noKept}</strong>
        <span>{settings.reciteKeep ? t.noKeptHint : t.keepingOff}</span>
      </div>
    )
  }
  const language = settings.language === 'ar' ? 'ar-EG' : 'en'
  const time = new Intl.DateTimeFormat(language, { timeStyle: 'short' })
  const dayAndTime = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' })
  const when = (id: string) => {
    const date = new Date(Number(id))

    return date.toDateString() === new Date().toDateString() ? t.todayAt(time.format(date)) : dayAndTime.format(date)
  }
  const removeAsked = async (id: string) => {
    setHasFailed(false)
    try {
      await remove(id)
    } catch {
      setAsked(undefined)
      setHasFailed(true)
    }
  }

  return (
    <div className="panel-list panel-form is-rows">
      {recitals.map(({ id, review }) => {
        const mistakes = mistakesOf(review)
        const corrected = correctedOf(review)

        return (
          <div key={id} className="kept-recital">
            <button ref={id === lastOpened ? last : undefined} type="button" className="kept-open" onClick={() => onOpen(review)}>
              <strong>{t.reciteReached(surahName(review.range.surah), n(review.range.from), n(review.reached?.ayah ?? review.range.from))}</strong>
              <span>
                {when(id)}
                {t.between}
                {mistakes > 0 ? t.reciteMistakes(mistakes, n(mistakes)) : t.reciteNoMistakes}
                {corrected > 0 ? `${t.between}${t.reciteCorrected(corrected, n(corrected))}` : null}
              </span>
            </button>
            {asked === id ? (
              <>
                <button type="button" className="button is-small is-sure" autoFocus onClick={() => void removeAsked(id)} aria-label={t.deleteSurely}>
                  {t.delete}
                </button>
                <button type="button" className="button is-small" onClick={() => setAsked(undefined)}>
                  {t.cancel}
                </button>
              </>
            ) : (
              <button type="button" className="icon-button" onClick={() => setAsked(id)} title={t.deleteRecital} aria-label={t.deleteRecital}>
                <Trash2 size={18} />
              </button>
            )}
          </div>
        )
      })}
      {hasFailed ? <p className="recite-error" role="alert">{t.deleteFailed}</p> : null}
    </div>
  )
}

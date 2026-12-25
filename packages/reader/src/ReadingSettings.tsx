import { PAGE_COUNT, type Reading } from '@mushaf/core'
import { RotateCcw } from 'lucide-react'

import { useReader } from './context.tsx'
import { Toggle } from './controls.tsx'

/** Pages a day; 20 is a juz. */
const GOALS = [0, 1, 2, 4, 10, 20]

/** The settings for reading: the daily goal, the khatma, and the sound of a page. */
export function ReadingSettings() {
  const { t, n, settings, update, toast } = useReader()
  const { reading } = settings
  const setReading = (change: Partial<Reading>) => update(current => ({ ...current, reading: { ...current.reading, ...change } }))
  const startOver = () => {
    const read = reading.khatma
    setReading({ khatma: [] })
    toast(t.khatmaCleared, { label: t.undo, run: () => setReading({ khatma: read }) })
  }

  return (
    <section className="settings-section">
      <h3>{t.reading}</h3>
      <div className="setting-toggle is-stacked">
        <span>{t.dailyGoal}</span>
        <div className="segmented">
          {GOALS.map(goal => (
            <button key={goal} type="button" aria-pressed={reading.goal === goal} onClick={() => setReading({ goal })}>
              {goal === 0 ? t.goalOff : n(goal)}
            </button>
          ))}
        </div>
      </div>
      <p className="settings-hint">{t.goalHint}</p>
      <div className="setting-toggle">
        <span>{t.khatma}</span>
        <span className="setting-value">{t.khatmaProgress(n(reading.khatma.length), n(PAGE_COUNT))}</span>
      </div>
      {reading.khatmas > 0 ? <p className="settings-hint">{t.khatmas(n(reading.khatmas))}</p> : null}
      {reading.khatma.length > 0 ? (
        <button type="button" className="panel-action" onClick={startOver}>
          <RotateCcw size={16} aria-hidden="true" />
          {t.startOver}
        </button>
      ) : null}
      <Toggle label={t.pageSound} on={settings.pageSound} onChange={pageSound => update(current => ({ ...current, pageSound }))} />
    </section>
  )
}

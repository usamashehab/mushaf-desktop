import type { CSSProperties } from 'react'

import { stepZoom, THEMES, WEIGHTS, ZOOMS, type Theme, type ThemeChoice } from '@mushaf/core'
import { Check } from 'lucide-react'

import { useReader } from './context.tsx'
import { Toggle } from './controls.tsx'
import { useMedia, usePhone } from './media.ts'

const moods: readonly ThemeChoice[] = [...THEMES, 'auto']

/** How the page looks: its text's size and weight, its mood, and, on a computer, its layout. */
export function DisplayPanel() {
  const { settings, update, t, n } = useReader()
  const phone = usePhone()
  const touch = useMedia('(hover: none)')
  const layouts = { auto: t.layoutAuto, single: t.layoutSingle, double: t.layoutDouble }
  const setZoom = (zoom: number) => update(current => ({ ...current, zoom }))
  // Pinched between two steps, the slider stands at the nearest.
  const step = ZOOMS.reduce((best, size, i) => (Math.abs(size - settings.zoom) < Math.abs((ZOOMS[best] ?? 1) - settings.zoom) ? i : best), 0)

  return (
    <div className="display-panel" onKeyDown={event => {
      // Leave the slider's navigation keys to the browser.
      if (event.key === ' ' || (event.target instanceof HTMLInputElement && /^(Arrow|Home|End|Page)/.test(event.key))) {
        event.stopPropagation()
      }
    }}>
      <section className="settings-section">
        <h3 className="display-heading">
          {t.textSize}
          <button type="button" title={t.resetSize} disabled={settings.zoom === 1} onClick={() => setZoom(1)}>
            <bdi dir="ltr">{n(Math.round(settings.zoom * 100))}{t.percent}</bdi>
          </button>
        </h3>
        <div className="display-size">
          <button type="button" className="is-smaller" aria-label={t.zoomOut} disabled={settings.zoom <= ZOOMS[0]} onClick={() => setZoom(stepZoom(settings.zoom, -1))}>
            {t.sizeLetter}
          </button>
          <input
            type="range"
            aria-label={t.textSize}
            aria-valuetext={`${n(Math.round(settings.zoom * 100))}${t.percent}`}
            min={0}
            max={ZOOMS.length - 1}
            step={1}
            value={step}
            style={{ '--fill': `${(step / (ZOOMS.length - 1)) * 100}%` } as CSSProperties}
            onChange={event => setZoom(ZOOMS[event.target.valueAsNumber] ?? 1)}
          />
          <button type="button" className="is-larger" aria-label={t.zoomIn} disabled={settings.zoom >= (ZOOMS.at(-1) ?? 3)} onClick={() => setZoom(stepZoom(settings.zoom, 1))}>
            {t.sizeLetter}
          </button>
        </div>
        {touch && <p className="settings-hint">{t.sizeHint}</p>}
      </section>
      <section className="settings-section">
        <h3>{t.textWeight}</h3>
        <div className="display-segments is-weights" role="group" aria-label={t.textWeight}>
          {WEIGHTS.map(weight => (
            <button type="button" key={weight} data-weight={weight} aria-pressed={settings.weight === weight} onClick={() => update(current => ({ ...current, weight }))}>
              {t.weights[weight]}
            </button>
          ))}
        </div>
      </section>
      <section className="settings-section">
        <h3>{t.theme}</h3>
        <div className="display-moods" role="group" aria-label={t.theme}>
          {moods.map(theme => (
            <button type="button" key={theme} aria-pressed={settings.theme === theme} onClick={() => update(current => ({ ...current, theme }))}>
              <span className="mood-preview" aria-hidden="true">
                <MoodPage theme={theme === 'auto' ? 'day' : theme} />
                {theme === 'auto' && <MoodPage theme="night" />}
              </span>
              {t.themes[theme]}
              {settings.theme === theme && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
        </div>
        <p className="settings-hint">{t.themeHint}</p>
      </section>
      {!phone && (
        <section className="settings-section">
          <h3>{t.pageLayout}</h3>
          <div className="display-segments" role="group" aria-label={t.pageLayout}>
            {(['auto', 'single', 'double'] as const).map(spread => (
              <button type="button" key={spread} aria-pressed={settings.spread === spread} onClick={() => update(current => ({ ...current, spread }))}>
                {layouts[spread]}
              </button>
            ))}
          </div>
          <div className="display-segments" role="group" aria-label={t.pageSize}>
            {(['page', 'width'] as const).map(value => (
              <button type="button" key={value} aria-pressed={(settings.fit === 'width') === (value === 'width')} onClick={() => update(current => ({ ...current, fit: value }))}>
                {value === 'page' ? t.fitPage : t.fitWidth}
              </button>
            ))}
          </div>
          <Toggle label={t.focusMode} on={settings.focusMode} onChange={focusMode => update(current => ({ ...current, focusMode }))} />
          <p className="settings-hint">{t.focusHint}</p>
        </section>
      )}
    </div>
  )
}

/** A mood as it will look: a page of it, with its frame, its text, an ayah lit and its button. */
function MoodPage({ theme }: { theme: Theme }) {
  return (
    <span className="mood" data-theme={theme}>
      <i className="mood-frame" />
      <i className="mood-line" />
      <i className="mood-line is-lit" />
      <i className="mood-line is-short" />
      <i className="mood-button" />
    </span>
  )
}

import { pageOfAyah, rangeOnPage, rangeToEnd, type AyahRange } from '@mushaf/core'

import { useReader } from './context.tsx'

const count = (length: number) => Array.from({ length }, (_, i) => i + 1)

/** Some ayahs of a surah, by two ways most want, or by choosing the first and the last. */
export function RangePicker({ range, onChange }: { range: AyahRange; onChange: (range: AyahRange) => void }) {
  const { data, t, n, surahName } = useReader()
  const { surah, from, to } = range
  const start = { surah, ayah: from }
  const ayahs = count(data.meta.surahs[surah - 1]?.ayahCount ?? 1)
  const presets: [string, AyahRange][] = [
    [t.rangePage, rangeOnPage(data.layout, pageOfAyah(data.meta, start) ?? 1, start)],
    [t.rangeSurah, rangeToEnd(data.meta, start)],
  ]

  return (
    <div className="range-picker">
      <div className="range-presets">
        {presets.map(([label, preset]) => (
          <button key={label} type="button" className="chip" aria-pressed={to === preset.to} onClick={() => onChange(preset)}>
            {label}
          </button>
        ))}
      </div>
      <div className="range-fields">
        <label className="range-surah">
          <span>{t.surah}</span>
          <select
            value={surah}
            onChange={event => {
              const next = Number(event.target.value)
              onChange(rangeOnPage(data.layout, pageOfAyah(data.meta, { surah: next, ayah: 1 }) ?? 1, { surah: next, ayah: 1 }))
            }}
          >
            {data.meta.surahs.map(one => (
              <option key={one.number} value={one.number}>
                {n(one.number)}. {surahName(one.number)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t.fromAyah}</span>
          <select
            value={from}
            onChange={event => {
              const next = Number(event.target.value)
              onChange({ surah, from: next, to: Math.max(next, to) })
            }}
          >
            {ayahs.map(ayah => (
              <option key={ayah} value={ayah}>
                {n(ayah)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t.toAyah}</span>
          <select value={to} onChange={event => onChange({ surah, from, to: Number(event.target.value) })}>
            {ayahs.slice(from - 1).map(ayah => (
              <option key={ayah} value={ayah}>
                {n(ayah)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  )
}

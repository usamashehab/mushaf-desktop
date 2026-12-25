import { memo, useMemo, useState } from 'react'

import { findReciters, hasSurah, KNOWN_RECITERS, RECITERS, reciterOf, type Reciter, type ReciterStyle } from '@mushaf/core'
import { Check, Search, Star } from 'lucide-react'

import { useReader, type ReaderState } from './context.tsx'

const styles = ['all', 'murattal', 'mujawwad', 'muallim'] as const
const known = KNOWN_RECITERS.map(reciterOf)

// Some recordings share both the name and the style. Keep their catalogue numbers visible.
const variantKey = (one: Reciter) => one.nameArabic + '/' + one.style
const variants = new Map<string, number>()
for (const one of RECITERS) {
  const key = variantKey(one)
  variants.set(key, (variants.get(key) ?? 0) + 1)
}

interface RowProps {
  id: string
  name: string
  detail: string
  missing: boolean
  chosen: boolean
  favorite: boolean
  action: string
  update: ReaderState['update']
}

const ReciterRow = memo(function ReciterRow({ id, name, detail, missing, chosen, favorite, action, update }: RowProps) {
  const toggle = () => update(current => ({
    ...current,
    favoriteReciters: current.favoriteReciters.includes(id)
      ? current.favoriteReciters.filter(item => item !== id)
      : [id, ...current.favoriteReciters],
  }))

  return (
    <div className="reciter-row">
      <button
        type="button"
        className="reciter-choice"
        aria-pressed={chosen}
        data-missing={missing}
        onClick={() => update(current => ({ ...current, reciter: id }))}
      >
        <span>
          <span className="reciter-name">{name}</span>
          {detail && <span className="reciter-detail">{detail}</span>}
        </span>
        <span className="reciter-check">{chosen && <Check size={19} aria-hidden="true" />}</span>
      </button>
      <button
        type="button"
        className="reciter-star"
        aria-label={[action, name, detail].filter(Boolean).join(' · ')}
        title={action}
        aria-pressed={favorite}
        onClick={toggle}
      >
        <Star size={18} fill={favorite ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>
    </div>
  )
})

export function ReciterPicker({ surah }: { surah: number }) {
  const { settings, update, t, n, surahName } = useReader()
  const [query, setQuery] = useState('')
  const [style, setStyle] = useState<ReciterStyle | 'all'>('all')
  const { language, favoriteReciters } = settings
  const field = language === 'ar' ? 'nameArabic' : 'nameLatin'
  const typed = query.trim()
  const filtered = typed !== '' || style !== 'all'
  const results = useMemo(() => {
    const order = new Intl.Collator(language)
    return findReciters(typed)
      .filter(one => style === 'all' || one.style === style)
      .sort((a, b) => order.compare(a[field], b[field]))
  }, [typed, style, language, field])
  const favorites = new Set(favoriteReciters)
  const groups = filtered ? [] : [
    { label: t.favorites, items: favoriteReciters.map(reciterOf) },
    { label: t.knownReciters, items: known },
  ]
  const missingLabel = t.lacksSurah(surahName(surah))
  const row = (one: Reciter) => {
    const missing = !hasSurah(one, surah)
    const favorite = favorites.has(one.id)
    const detail = [
      one.style !== 'murattal' && t.reciterStyles[one.style],
      (variants.get(variantKey(one)) ?? 0) > 1 && t.recordingNumber(n(Number(one.id.split('/r').at(-1)))),
      one.missing.length > 0 && t.someSurahs(114 - one.missing.length, n(114 - one.missing.length)),
      missing && missingLabel,
    ].filter(Boolean).join(t.between)

    return (
      <ReciterRow
        key={one.id}
        id={one.id}
        name={one[field]}
        detail={detail}
        missing={missing}
        chosen={settings.reciter === one.id}
        favorite={favorite}
        action={favorite ? t.removeFavorite : t.addFavorite}
        update={update}
      />
    )
  }

  return (
    <div className="reciter-picker" onKeyDown={event => {
      // Space activates a focused button without turning the page.
      if (event.key === ' ') event.stopPropagation()
    }}>
      <label className="panel-filter reciter-search">
        <Search size={17} aria-hidden="true" />
        <input type="search" dir="auto" aria-label={t.findReciter} placeholder={t.findReciter} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <div className="reciter-filters">
        {styles.map(item => (
          <button key={item} type="button" aria-pressed={style === item} onClick={() => setStyle(item)}>
            {item === 'all' ? t.allStyles : t.reciterStyles[item]}
          </button>
        ))}
      </div>
      <div className="reciter-list" role="group" aria-label={t.chooseReciter}>
        {groups.map(({ label, items }) => items.length > 0 && (
          <section key={label} aria-label={label}>
            <h3>{label}</h3>
            {items.map(row)}
          </section>
        ))}
        <section aria-label={t.allReciters}>
          <div className="reciter-heading">
            {!filtered && <h3>{t.allReciters}</h3>}
            <span role="status">{results.length ? t.reciterCount(results.length, n(results.length)) : t.noReciters}</span>
          </div>
          {results.map(row)}
        </section>
        <p className="reciter-credit">{t.recitationsCredit}</p>
      </div>
    </div>
  )
}

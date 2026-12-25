import { readFileSync } from 'node:fs'
import { useState, type ReactNode } from 'react'

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { DEFAULT_SETTINGS, RECITERS, THEMES, type Settings } from '@mushaf/core'

import { ReaderContext, digitsFor } from '../src/context.tsx'
import { DisplayPanel } from '../src/DisplayPanel.tsx'
import { stringsFor } from '../src/i18n.ts'
import type { ReaderData } from '../src/platform.ts'
import { ReciterPicker } from '../src/ReciterPicker.tsx'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function show(panel: ReactNode, initial: Partial<Settings> = {}) {
  function Wrapper() {
    const [settings, update] = useState<Settings>({ ...DEFAULT_SETTINGS, language: 'en', ...initial })
    return (
      <ReaderContext.Provider value={{
        settings,
        update,
        t: stringsFor(settings.language),
        n: digitsFor(settings.language),
        surahName: () => 'Al-Maidah',
        data: {} as ReaderData,
        platform: { loadSettings: vi.fn(), saveSettings: vi.fn(), pageFont: vi.fn(), extraFont: vi.fn() },
        open: vi.fn(),
        toast: vi.fn(),
      }}>
        {panel}
        <output data-testid="settings">{JSON.stringify(settings)}</output>
      </ReaderContext.Provider>
    )
  }
  render(<Wrapper />)
  return () => JSON.parse(screen.getByTestId('settings').textContent ?? '') as Settings
}

const button = (name: string) => screen.getByRole('button', { name })

describe('reciter picker', () => {
  test('keeps the catalogue in name order and stars independently of choosing', () => {
    const settings = show(<ReciterPicker surah={5} />)
    const all = screen.getByRole('region', { name: 'All reciters' })
    const names = Array.from(all.querySelectorAll('.reciter-name'), el => el.textContent)
    expect(names).toEqual(RECITERS.map(one => one.nameLatin).sort(new Intl.Collator('en').compare))
    const known = within(screen.getByRole('region', { name: 'Best known' }))
    const name = 'Mahmoud Khalil Al-Hussary'
    const original = settings().reciter
    fireEvent.click(known.getByRole('button', { name: 'Add to favourites · ' + name }))
    expect(settings().reciter).toBe(original)
    const favorites = within(screen.getByRole('region', { name: 'Favourites' }))
    fireEvent.click(favorites.getByRole('button', { name }))
    expect(settings().reciter).toBe('mahmoud-husary/r1')
    expect(known.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
    const star = favorites.getByRole('button', { name: 'Remove from favourites · ' + name })
    expect(star).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(star)
    expect(screen.queryByRole('region', { name: 'Favourites' })).toBeNull()
    expect(settings().favoriteReciters).toEqual([])
  })

  test('filters by style and either alphabet, with no duplicate shortcuts', () => {
    const settings = show(<ReciterPicker surah={5} />, { language: 'ar' })
    const t = stringsFor('ar')
    const search = screen.getByRole('searchbox', { name: t.findReciter })
    fireEvent.change(search, { target: { value: 'Hussary' } })
    expect(screen.queryByText(t.knownReciters)).toBeNull()
    expect(screen.getAllByText('محمود خليل الحصري')).toHaveLength(3)
    fireEvent.click(button(t.reciterStyles.muallim))
    fireEvent.click(screen.getByText('محمود خليل الحصري'))
    expect(settings().reciter).toBe('mahmoud-husary/r6')
    fireEvent.change(search, { target: { value: 'الحصري' } })
    fireEvent.click(button(t.reciterStyles.mujawwad))
    fireEvent.click(screen.getByText('محمود خليل الحصري'))
    expect(settings().reciter).toBe('mahmoud-husary/r2')
    fireEvent.change(search, { target: { value: 'zzzz' } })
    expect(screen.getByText(t.noReciters)).toBeTruthy()
    expect(screen.getByText(t.recitationsCredit)).toBeTruthy()
  })

  test('warns about a missing surah without disabling selection or moving the list', () => {
    const settings = show(<ReciterPicker surah={5} />)
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'Jebreen' } })
    const list = screen.getByRole('group')
    list.scrollTop = 20
    const choice = screen.getByRole('button', { name: /^Ibrahim Al-Jebreen.*107 surahs.*Without Al-Maidah/ })
    fireEvent.click(choice)
    expect(settings().reciter).toBe('ibrahim-jibreen/r1')
    expect(choice).toHaveAttribute('aria-pressed', 'true')
    expect(list.scrollTop).toBe(20)
    expect(search).toHaveValue('Jebreen')
  })
})

describe('display panel', () => {
  test('keeps slider and button keys out of page navigation but lets Escape through', () => {
    const navigate = vi.fn()
    show(<div onKeyDown={navigate}><DisplayPanel /></div>)
    const slider = screen.getByLabelText('Text size')
    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    fireEvent.keyDown(slider, { key: 'Home' })
    fireEvent.keyDown(button('Zoom in'), { key: ' ' })
    expect(navigate).not.toHaveBeenCalled()
    fireEvent.keyDown(slider, { key: 'Escape' })
    expect(navigate).toHaveBeenCalledOnce()
  })

  test('steps from pinch sizes, stops at both limits and resets', () => {
    const settings = show(<DisplayPanel />, { zoom: 1.13 })
    const plus = button('Zoom in')
    const minus = button('Zoom out')
    fireEvent.click(plus)
    expect(settings().zoom).toBe(1.15)
    fireEvent.change(screen.getByLabelText('Text size'), { target: { value: '3' } })
    expect(settings().zoom).toBe(1.5)
    for (let i = 0; i < 12; i++) fireEvent.click(plus)
    expect(plus).toBeDisabled()
    for (let i = 0; i < 12; i++) fireEvent.click(minus)
    expect(minus).toBeDisabled()
    fireEvent.click(plus)
    fireEvent.click(screen.getByTitle('Size of the printed Mushaf'))
    expect(settings().zoom).toBe(1)
    expect(button('100%')).toBeTruthy()
  })

  test('changes weight, fit, spread, focus and mood', () => {
    const settings = show(<DisplayPanel />)
    const t = stringsFor('en')
    expect(button(t.fitPage)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText(t.sizeHint)).toBeNull()
    fireEvent.click(button(t.fitWidth))
    fireEvent.click(button(t.layoutDouble))
    fireEvent.click(screen.getByRole('switch'))
    for (const theme of [...THEMES, 'auto'] as const) {
      const swatch = button(t.themes[theme])
      fireEvent.click(swatch)
      expect(swatch).toHaveAttribute('aria-pressed', 'true')
      expect(settings().theme).toBe(theme)
      expect(Array.from(swatch.querySelectorAll<HTMLElement>('.mood'), el => el.dataset.theme))
        .toEqual(theme === 'auto' ? ['day', 'night'] : [theme])
    }
    fireEvent.click(button(t.weights.bold))
    expect(button(t.weights.bold)).toHaveAttribute('aria-pressed', 'true')
    expect(settings()).toMatchObject({ fit: 'width', spread: 'double', focusMode: true, weight: 'bold' })
  })

  test('on a phone, only the text and the mood are asked about: the page fits itself', () => {
    const media = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
      ...media(query),
      matches: query.includes('hover: none') || query.includes('pointer: coarse'),
    }))
    const settings = show(<DisplayPanel />, { language: 'ar', fit: 'auto' })
    const t = stringsFor('ar')
    expect(screen.queryByRole('button', { name: t.fitWidth })).toBeNull()
    expect(settings().fit).toBe('auto')
    expect(button('١٠٠٪')).toBeTruthy()
    expect(screen.queryByText(t.pageLayout)).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.getByText(t.sizeHint)).toBeTruthy()
  })
})

type Colour = [number, number, number]
const linear = (hex: string): Colour => {
  const channel = (start: number) => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return [channel(0), channel(2), channel(4)]
}
const luminance = ([r, g, b]: Colour) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const ratio = (one: Colour, other: Colour) => {
  const [dark, light] = [luminance(one) + 0.05, luminance(other) + 0.05].sort((a, b) => a - b) as [number, number]
  return light / dark
}

describe('mood contrast', () => {
  const css = readFileSync(import.meta.dirname + '/../src/moods.css', 'utf8')
  const moods = ['day', 'sepia', 'green', 'blue', 'rose', 'night', 'forest', 'black']

  test.each(moods)('%s page, ornaments and controls', theme => {
    const block = css.split(`.reader[data-theme='${theme}'],\n.mood[data-theme='${theme}'] {`)[1]?.split('}')[0] ?? ''
    const dark = ['night', 'forest', 'black'].includes(theme)
    expect(block).toContain(`color-scheme: ${dark ? 'dark' : 'light'};`)
    const colors = new Map(Array.from(block.matchAll(/--([\w-]+):\s*#([\da-f]{6});/gi), match => [match[1], match[2]]))
    const colour = (name: string) => {
      const hex = colors.get(name)
      if (!hex) throw new Error('Missing colour ' + name)
      return linear(hex)
    }
    const check = (front: string, back: string, min: number) =>
      expect(ratio(colour(front), colour(back)), front + ' on ' + back).toBeGreaterThanOrEqual(min)

    check('quran-ink', 'paper', dark ? 9 : 10)
    if (dark) expect(ratio(colour('quran-ink'), colour('paper'))).toBeLessThanOrEqual(13)
    for (const background of ['word-hover', 'word-active', 'frame-inner']) {
      check('quran-ink', background, 7)
      check('accent', background, 4.5)
    }
    check('page-muted', 'paper', 4.5)
    for (const surface of ['surface', 'surface-solid', 'paper', 'accent-soft', 'hover']) {
      for (const text of ['ink', 'muted', 'accent']) check(text, surface, 4.5)
    }
    check('on-accent', 'accent', 4.5)
    for (const mark of ['mark-right', 'mark-wrong', 'mark-unclear', 'mark-help']) {
      for (const surface of ['paper', 'surface', 'surface-solid']) check(mark, surface, 4.5)
    }
    expect(colour('mark-help')).not.toEqual(colour('accent'))
    for (const background of ['paper', 'frame-fill', 'frame-inner']) check('frame-stroke', background, 3)
    if (theme === 'black') {
      expect(colors.get('paper')).toBe('000000')
      expect(colors.get('bg')).toBe('000000')
    }
  })
})

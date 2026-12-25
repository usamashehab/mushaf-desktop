import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { PackLayout, QuranMeta, SearchText, Settings } from '@mushaf/core'
import type { PackManifest } from '@mushaf/packs'

import { fitFontSize, fitPhone, prefersSpread } from '../src/geometry.ts'
import { surahNameGlyphs } from '../src/MushafPage.tsx'
import {
  Reader,
  type AgentAlert,
  type AgentSession,
  type AgentsBridge,
  type Integration,
  type Library,
  type Platform,
  type ReaderData,
  type Recitation,
  type ReciteBridge,
  type Span,
} from '../src/index.ts'

import layout from '../../../data/packs/qcf-v2/layout.json' with { type: 'json' }
import manifest from '../../../data/packs/qcf-v2/manifest.json' with { type: 'json' }
import meta from '../../../data/quran-meta.json' with { type: 'json' }
import searchText from '../../../data/search-text.json' with { type: 'json' }

const data: ReaderData = {
  meta: meta as QuranMeta,
  manifest: manifest as PackManifest,
  layout: layout as PackLayout,
  searchText: searchText as SearchText,
}
const lineEm = data.layout.lineEm

const platform = (): Platform & { saved: Settings[] } => {
  const saved: Settings[] = []

  return {
    saved,
    pageFont: (_, page) => `/fonts/p${page}.woff2`,
    extraFont: (_, which) => `/fonts/${which}`,
    loadSettings: async () => null,
    saveSettings: async settings => {
      saved.push(settings)
    },
  }
}

afterEach(cleanup)

describe('page geometry', () => {
  test('the font size fits the page to the tighter of width and height', () => {
    const tall = fitFontSize({ width: 600, height: 4000, lineEm, pages: 1 })
    const wide = fitFontSize({ width: 4000, height: 800, lineEm, pages: 1 })
    // The page, its margins and the cover either side, beside the page edges' 12px.
    expect(tall).toBeCloseTo((600 - 24) / (lineEm * 1.07 + 3.2 + 1), 1)
    expect(wide).toBeLessThan(800 / 30)
  })

  test("on a phone the page fills the width, and its lines spread down the height", () => {
    const { fontSize, box } = fitPhone({ width: 402, height: 778, lineEm })
    expect(fontSize * (lineEm * 1.07 + 2 * box.padX)).toBeCloseTo(402, 0)
    expect(fontSize * (15 * box.pitch + box.head + box.foot)).toBeCloseTo(778, 0)
    // Short of height, the lines keep the print's spacing and the page narrows.
    const short = fitPhone({ width: 402, height: 500, lineEm })
    expect(short.box.pitch).toBeCloseTo(1.8, 2)
    expect(short.fontSize).toBeLessThan(fontSize)
  })

  test('on its side, a phone shows the page as wide as the screen, scrolled down', () => {
    const { fontSize, box } = fitPhone({ width: 750, height: 390, lineEm, fit: 'width' })
    expect(fontSize * (lineEm * 1.07 + 2 * box.padX)).toBeCloseTo(750, 0)
    expect(box.pitch).toBeCloseTo(1.8, 2)
    expect(fontSize * 15 * box.pitch).toBeGreaterThan(390 * 2)
  })

  test('at a desk, a page as wide as a wide window stops short of too large to read', () => {
    const at = (width: number) => fitFontSize({ width, height: 700, lineEm, pages: 1, fit: 'width' })
    expect(at(800)).toBeGreaterThan(fitFontSize({ width: 800, height: 700, lineEm, pages: 1 }))
    expect(at(2400)).toBe(at(1000))
  })

  test('two pages face each other only when the window is wide', () => {
    expect(prefersSpread(1600, 1000, lineEm)).toBe(true)
    expect(prefersSpread(1000, 1100, lineEm)).toBe(false)
  })

  test('surah names are drawn as the name glyph then "سورة"', () => {
    expect(surahNameGlyphs(1)).toBe('')
    expect(surahNameGlyphs(99)).toBe('')
    expect(surahNameGlyphs(114)).toBe('')
  })
})

describe('the reader', () => {
  const shownPages = () => [...document.querySelectorAll<HTMLElement>('.mushaf-page')].map(page => Number(page.dataset['page']))

  test('opens on the saved page and turns leftward, a spread at a time in a wide window', async () => {
    render(<Reader data={data} platform={platform()} settings={{ page: 50 }} />)
    await waitFor(() => expect(shownPages()).toEqual([49, 50]))
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(shownPages()).toEqual([51, 52])
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(shownPages()).toEqual([47, 48])
  })

  test('single pages turn one at a time', async () => {
    render(<Reader data={data} platform={platform()} settings={{ page: 50, spread: 'single' }} />)
    await waitFor(() => expect(shownPages()).toEqual([50]))
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(shownPages()).toEqual([51])
    fireEvent.keyDown(window, { key: 'End' })
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(shownPages()).toEqual([604])
  })

  test('says where it is: the last page in view, and whether it turned or went straight there', async () => {
    const moves: [number, string][] = []
    render(<Reader data={data} platform={platform()} settings={{ page: 50 }} onNavigate={(page, kind) => moves.push([page, kind])} />)
    await waitFor(() => expect(shownPages()).toEqual([49, 50]))
    await waitFor(() => expect(moves.at(-1)).toEqual([50, 'jump']))
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    await waitFor(() => expect(moves.at(-1)).toEqual([52, 'turn']))
    fireEvent.keyDown(window, { key: 'End' })
    await waitFor(() => expect(moves.at(-1)).toEqual([604, 'jump']))
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    await waitFor(() => expect(moves.at(-1)).toEqual([602, 'turn']))
    const input = await search('٥٠')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(moves.at(-1)).toEqual([50, 'jump']))
  })

  test('fonts can come as bytes, asked for only when not loaded yet', async () => {
    const asked: number[] = []
    const bytes: Platform = {
      ...platform(),
      pageFont: (_, page) => async () => {
        asked.push(page)

        return new ArrayBuffer(8)
      },
    }
    render(<Reader data={data} platform={bytes} settings={{ page: 300, spread: 'single' }} />)
    await waitFor(() => expect(shownPages()).toEqual([300]))
    await waitFor(() => expect(asked).toContain(300))
    expect(asked.filter(page => page === 300)).toHaveLength(1)
    expect(asked).toEqual(expect.arrayContaining([301, 299, 302]))
  })

  const search = async (text: string) => {
    const input = await screen.findByRole('combobox')
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: text } })

    return input
  }

  test('go to an ayah shows its page with the ayah picked out', async () => {
    render(<Reader data={data} platform={platform()} settings={{ spread: 'single' }} />)
    const input = await search('٢:٢٥٥')
    await screen.findByRole('option', { name: /البقرة، الآية ٢٥٥/ })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(shownPages()).toEqual([42]))
    const picked = [...document.querySelectorAll<HTMLElement>('.mushaf-word.is-active')]
    expect(new Set(picked.map(word => word.dataset['ayah']))).toEqual(new Set(['2:255']))
    expect(picked.at(-1)?.dataset['text']).toBe('٢٥٥')
  })

  const activeAyahs = () => new Set([...document.querySelectorAll<HTMLElement>('.mushaf-word.is-active')].map(word => word.dataset['ayah']))
  const wordOf = (ayah: string) =>
    waitFor(() => {
      const word = document.querySelector<HTMLElement>(`.mushaf-word[data-ayah="${ayah}"]`)
      if (!word) {
        throw new Error(`no word of ${ayah}`)
      }

      return word
    })

  test('the arrows up and down pick the ayah after and before, and Enter opens its menu', async () => {
    render(<Reader data={data} platform={platform()} settings={{ page: 50, spread: 'single' }} />)
    fireEvent.click(await wordOf('3:9'))
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(await wordOf('3:9'))
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    expect(activeAyahs()).toEqual(new Set(['3:8']))
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    expect(shownPages()).toEqual([51])
    await waitFor(() => expect(activeAyahs()).toEqual(new Set(['3:10'])))
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(screen.getByRole('menu').contains(document.activeElement)).toBe(true)
  })

  test('a click picks an ayah; a second click, or one off the book, lets it go', async () => {
    render(<Reader data={data} platform={platform()} settings={{ page: 50, spread: 'single' }} />)
    const word = await wordOf('3:5')
    fireEvent.click(word)
    expect(activeAyahs()).toEqual(new Set(['3:5']))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.click(word)
    expect(activeAyahs()).toEqual(new Set())
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    fireEvent.click(word)
    fireEvent.click(document.querySelector('.view')!)
    expect(activeAyahs()).toEqual(new Set())
  })

  test('copying the ayah lets it go', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<Reader data={data} platform={platform()} settings={{ page: 50, spread: 'single' }} />)
    fireEvent.click(await wordOf('3:5'))
    fireEvent.click(screen.getByRole('menuitem', { name: /انسخ الآية/ }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(activeAyahs()).toEqual(new Set())
  })

  test('a sideways drag turns the page, rightward to the next, and picks no ayah', async () => {
    render(<Reader data={data} platform={platform()} settings={{ page: 50, spread: 'single' }} />)
    const drag = (target: HTMLElement, dx: number, dy = 0) => {
      fireEvent.pointerDown(target, { button: 0, isPrimary: true, clientX: 500, clientY: 400 })
      fireEvent.pointerMove(window, { clientX: 500 + dx, clientY: 400 + dy })
      fireEvent.pointerUp(window, { clientX: 500 + dx, clientY: 400 + dy })
      fireEvent.click(target)
    }
    drag(await wordOf('3:5'), 120)
    expect(shownPages()).toEqual([51])
    expect(activeAyahs()).toEqual(new Set())
    drag(document.querySelector<HTMLElement>('.mushaf-word')!, -120)
    expect(shownPages()).toEqual([50])
    drag(await wordOf('3:5'), 10, 120)
    expect(shownPages()).toEqual([50])
    expect(activeAyahs()).toEqual(new Set())
  })

  test('a two-finger swipe turns one page a gesture, fingers rightward to the next', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<Reader data={data} platform={platform()} settings={{ page: 50, spread: 'single' }} />)
      await waitFor(() => expect(shownPages()).toEqual([50]))
      const view = document.querySelector('.view')!
      fireEvent.wheel(view, { deltaX: -40 })
      fireEvent.wheel(view, { deltaX: -40 })
      fireEvent.wheel(view, { deltaX: -40 })
      expect(shownPages()).toEqual([51])
      act(() => vi.advanceTimersByTime(300))
      fireEvent.wheel(view, { deltaX: 80 })
      expect(shownPages()).toEqual([50])
      fireEvent.wheel(view, { deltaY: 80, deltaX: 20 })
      expect(shownPages()).toEqual([50])
    } finally {
      vi.useRealTimers()
    }
  })

  test('words search the ayahs, and a result opens its page', async () => {
    render(<Reader data={data} platform={platform()} settings={{ spread: 'single' }} />)
    await search('لا تأخذه سنة ولا نوم')
    const result = await screen.findByRole('option', { name: /البقرة: ٢٥٥/ })
    expect(result.querySelector('mark')?.textContent).toBe('لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ')
    fireEvent.click(result)
    await waitFor(() => expect(shownPages()).toEqual([42]))
  })

  test('a search that finds nothing says so, in the interface language', async () => {
    render(<Reader data={data} platform={platform()} settings={{ language: 'en' }} />)
    await search('xyzzy')
    expect(await screen.findByText(/Nothing found/)).toBeInTheDocument()
  })

  test('B bookmarks the page, D changes the theme, and settings are saved', async () => {
    vi.useFakeTimers()
    const where = platform()
    render(<Reader data={data} platform={where} settings={{ page: 77, spread: 'single' }} />)
    fireEvent.keyDown(window, { key: 'b' })
    fireEvent.keyDown(window, { key: 'd' })
    await act(() => vi.advanceTimersByTimeAsync(500))
    vi.useRealTimers()
    const last = where.saved.at(-1)
    expect(last?.bookmarks.map(mark => mark.page)).toEqual([77])
    expect(last?.theme).toBe('sepia')
    expect(document.querySelector('.reader')?.getAttribute('data-theme')).toBe('sepia')
    expect(document.querySelector('.mushaf-ribbon')).not.toBeNull()
  })

  test('F turns on focus mode: once the mouse rests the bars fade, and a move brings them back', async () => {
    vi.useFakeTimers()
    render(<Reader data={data} platform={platform()} settings={{ page: 77, spread: 'single' }} />)
    const reader = document.querySelector('.reader')
    await act(() => vi.advanceTimersByTimeAsync(4000))
    expect(reader).not.toHaveClass('is-calm')
    fireEvent.keyDown(window, { key: 'f' })
    await act(() => vi.advanceTimersByTimeAsync(3100))
    vi.useRealTimers()
    expect(reader).toHaveClass('is-calm')
    fireEvent.pointerMove(window)
    expect(reader).not.toHaveClass('is-calm')
  })

  describe('on a phone', () => {
    const matchMedia = window.matchMedia
    beforeEach(() => {
      window.matchMedia = (query => ({ ...matchMedia(query), matches: query.includes('hover: none') || query.includes('reduce') })) as typeof window.matchMedia
    })
    afterEach(() => {
      window.matchMedia = matchMedia
      vi.useRealTimers()
    })
    const show = () => render(<Reader data={data} platform={platform()} settings={{ page: 50 }} />)
    const areBarsAway = () => document.querySelector('.reader')!.classList.contains('is-bare')
    const press = (target: Element) => fireEvent.pointerDown(target, { button: 0, isPrimary: true, clientX: 200, clientY: 400 })
    const lift = (target: Element, x = 200) => {
      fireEvent.pointerMove(window, { clientX: x, clientY: 400 })
      fireEvent.pointerUp(window, { clientX: x, clientY: 400 })
      fireEvent.click(target)
    }
    const tap = (target: Element) => {
      press(target)
      lift(target)
    }

    test('the bars are away until a tap, even on a word, and a tap or a turn sends them away', async () => {
      show()
      const word = await wordOf('3:5')
      expect(shownPages()).toEqual([50])
      expect(areBarsAway()).toBe(true)
      tap(word)
      expect(areBarsAway()).toBe(false)
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      tap(word)
      expect(areBarsAway()).toBe(true)
      tap(word)
      press(word)
      lift(word, 320)
      expect(shownPages()).toEqual([51])
      expect(areBarsAway()).toBe(true)
    })

    test("holding an ayah opens its menu, and the next tap only closes it", async () => {
      show()
      const word = await wordOf('3:5')
      vi.useFakeTimers()
      press(word)
      act(() => vi.advanceTimersByTime(500))
      expect(screen.getByRole('menu')).toBeInTheDocument()
      lift(word)
      expect(screen.getByRole('menu')).toBeInTheDocument()
      expect(activeAyahs()).toEqual(new Set(['3:5']))
      tap(word)
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      expect(activeAyahs()).toEqual(new Set())
      expect(areBarsAway()).toBe(true)
    })

    test("the phone's back button closes what covers the page, and is the phone's own over the page alone", async () => {
      const listeners = new Set<() => void>()
      const onBack = (listener: () => void) => {
        listeners.add(listener)

        return () => listeners.delete(listener)
      }
      const back = () => act(() => listeners.forEach(listener => listener()))
      render(<Reader data={data} platform={{ ...platform(), onBack }} settings={{ page: 50 }} />)
      const word = await wordOf('3:5')
      expect(listeners.size).toBe(0)
      tap(word)
      fireEvent.click(document.querySelector('.location')!)
      expect(document.querySelector('.side-panel')).not.toBeNull()
      expect(listeners.size).toBe(1)
      back()
      expect(document.querySelector('.side-panel')).toBeNull()
      expect(listeners.size).toBe(0)
      tap(word)
      expect(areBarsAway()).toBe(false)
      back()
      expect(areBarsAway()).toBe(true)
      expect(listeners.size).toBe(0)
    })

    test('a surah picked in the index closes it and shows the page alone', async () => {
      show()
      tap(await wordOf('3:5'))
      fireEvent.click(document.querySelector('.location')!)
      fireEvent.click(await screen.findByRole('button', { name: /البقرة/ }))
      expect(shownPages()).toEqual([2])
      expect(document.querySelector('.side-panel')).toBeNull()
      expect(areBarsAway()).toBe(true)
    })
  })

  test('the auto theme follows the system into the night', () => {
    const matchMedia = window.matchMedia
    window.matchMedia = (query => ({ ...matchMedia(query), matches: query.includes('dark') || query.includes('reduce') })) as typeof window.matchMedia
    try {
      render(<Reader data={data} platform={platform()} settings={{ theme: 'auto' }} />)
      expect(document.querySelector('.reader')?.getAttribute('data-theme')).toBe('night')
    } finally {
      window.matchMedia = matchMedia
    }
  })

  test('a page in view twenty seconds counts toward the daily goal', async () => {
    vi.useFakeTimers()
    const where = platform()
    render(<Reader data={data} platform={where} settings={{ page: 77, spread: 'single', language: 'en', reading: { goal: 2 } }} />)
    await act(() => vi.advanceTimersByTimeAsync(19_000))
    expect(screen.getByRole('button', { name: 'Pages today: 0 of 2' })).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(1_500))
    expect(screen.getByRole('button', { name: 'Pages today: 1 of 2' })).toBeInTheDocument()
    // Saved a moment after.
    await act(() => vi.advanceTimersByTimeAsync(500))
    vi.useRealTimers()
    expect(where.saved.at(-1)?.reading).toMatchObject({ today: [77], khatma: [77] })
  })

  test('larger text runs on inside the same page, every word of it in order', async () => {
    const { rerender } = render(<Reader data={data} platform={platform()} settings={{ page: 562, spread: 'single' }} />)
    await waitFor(() => expect(document.querySelectorAll('.mushaf-word').length).toBeGreaterThan(100))
    const words = () => [...document.querySelectorAll<HTMLElement>('.mushaf-word')].map(word => word.dataset['text'])
    const page = document.querySelector<HTMLElement>('.mushaf-page')
    const printed = words()
    const size = page?.style.fontSize
    fireEvent.keyDown(window, { key: '+' })
    fireEvent.keyDown(window, { key: '+' })
    expect(document.querySelector('.mushaf-lines')).toHaveClass('is-scrolling')
    expect(words()).toEqual(printed)
    expect(page?.style.fontSize).toBe(size)
    expect(document.querySelectorAll('.mushaf-surah-header')).toHaveLength(1)
    fireEvent.keyDown(window, { key: '-' })
    fireEvent.keyDown(window, { key: '-' })
    expect(document.querySelector('.mushaf-lines')).not.toHaveClass('is-flowing')
    rerender(<div />)
  })

  test('bookmarks are listed, and one removed comes back with undo', async () => {
    const settings = {
      spread: 'single',
      bookmarks: [
        { id: 'a', page: 42, surah: 2, ayah: 255, color: 'green', createdAt: 2 },
        { id: 'b', page: 7, color: 'gold', createdAt: 1, label: 'حفظ' },
      ],
    }
    render(<Reader data={data} platform={platform()} settings={settings} />)
    fireEvent.keyDown(window, { key: 'm' })
    const rows = () => [...document.querySelectorAll('.bookmark-title')].map(title => title.textContent)
    expect(rows()).toEqual(['البقرة: ٢٥٥', 'حفظ'])
    fireEvent.click(screen.getAllByRole('button', { name: 'احذف العلامة' })[0] as HTMLElement)
    expect(rows()).toEqual(['حفظ'])
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }))
    expect(rows()).toEqual(['البقرة: ٢٥٥', 'حفظ'])
    fireEvent.click(screen.getByRole('button', { name: /حفظ/ }))
    expect(shownPages()).toEqual([7])
  })
})

describe('agents', () => {
  /** A bridge the test drives by hand. */
  function bridge(sessions: AgentSession[] = []) {
    const listeners: { alert?: (alert: AgentAlert) => void; sessions?: (sessions: AgentSession[]) => void; open?: (place: string) => void } = {}
    let integrations: Integration[] = [
      { id: 'claude', name: 'Claude Code', status: 'off', note: null, configPath: '', error: null },
      { id: 'codex', name: 'Codex', status: 'missing', note: null, configPath: '', error: null },
    ]
    const calls: string[] = []
    const agents: AgentsBridge = {
      state: async () => ({ sessions, pausedUntil: null }),
      onSessions: listener => ((listeners.sessions = listener), () => {}),
      onAlert: listener => ((listeners.alert = listener), () => {}),
      onPause: () => () => {},
      onOpenPlace: listener => ((listeners.open = listener), () => {}),
      takeOpenPlace: async () => null,
      pause: async until => void calls.push(`pause ${until === null ? 'off' : 'on'}`),
      integrations: async () => integrations,
      setIntegration: async (id, on) => {
        calls.push(`${on ? 'install' : 'uninstall'} ${id}`)
        integrations = integrations.map(one => (one.id === id ? { ...one, status: on ? 'on' : 'off' } : one))

        return integrations.find(one => one.id === id) as Integration
      },
    }

    return { agents, listeners, calls }
  }

  test('a working agent shows in the top bar, and its finish as a banner', async () => {
    const { agents, listeners } = bridge([{ agent: 'claude', session: 's', project: 'shop', started_at: Date.now() - 3 * 60_000, opened: true }])
    render(<Reader data={data} platform={{ ...platform(), agents }} settings={{ page: 50 }} />)
    expect(await screen.findByText(/Claude يعمل — ٣ د/)).toBeTruthy()
    act(() => {
      listeners.sessions?.([])
      listeners.alert?.({ agent: 'claude', project: 'shop', kind: 'finished', at: 1, workedMs: 4 * 60_000, sound: false })
    })
    expect(screen.queryByText(/Claude يعمل/)).toBeNull()
    expect(screen.getByText('أنهى Claude عمله')).toBeTruthy()
    expect(screen.getByText('shop — بعد ٤ د')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'إخفاء' }))
    expect(screen.queryByText('أنهى Claude عمله')).toBeNull()
  })

  test('mushaf open goes to the place it was given', async () => {
    const { agents, listeners } = bridge()
    render(<Reader data={data} platform={{ ...platform(), agents }} settings={{ page: 50, spread: 'single' }} />)
    await waitFor(() => expect(listeners.open).toBeDefined())
    act(() => listeners.open?.('2:255'))
    expect(document.querySelector('.mushaf-page')?.getAttribute('data-page')).toBe('42')
  })

  test('the settings tab connects an agent and sets its minutes', async () => {
    const { agents, calls } = bridge()
    const shown = platform()
    render(<Reader data={data} platform={{ ...shown, agents }} settings={{ page: 50, language: 'en' }} />)
    fireEvent.click(screen.getByTitle('Settings'))
    const connect = await screen.findByRole('switch', { name: 'Connect Claude Code' })
    expect(screen.getByRole('switch', { name: 'Connect Codex' }).hasAttribute('disabled')).toBe(true)
    expect(screen.queryByRole('combobox', { name: /Open the Mushaf after/ })).toBeNull()
    fireEvent.click(connect)
    // Just connected, it opens to show its minutes; a click on its name folds it back.
    await screen.findByText('Connected — opens after 2 minutes')
    fireEvent.change(screen.getByRole('combobox', { name: /Open the Mushaf after/ }), { target: { value: '5' } })
    const name = screen.getByRole('button', { expanded: true })
    fireEvent.click(name)
    expect(screen.queryByRole('combobox', { name: /Open the Mushaf after/ })).toBeNull()
    expect(name.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('switch', { name: 'A soft chime with each alert' }))
    expect(screen.getByRole('button', { name: 'Open in front' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Notify only' }))
    fireEvent.click(screen.getByRole('switch', { name: "Only when I'm away from the keyboard" }))
    fireEvent.click(screen.getByText('Pause until tomorrow'))
    expect(calls).toEqual(['install claude', 'pause on'])
    await waitFor(() => {
      const last = shown.saved.at(-1)
      expect(last?.agents['claude']?.openAfterMinutes).toBe(5)
      expect(last?.alerts).toMatchObject({ sound: true, openStyle: 'notify', onlyWhenIdle: false })
    })
  })

  test('without a bridge there is no agents section', () => {
    render(<Reader data={data} platform={platform()} settings={{ page: 50, language: 'en' }} />)
    fireEvent.click(screen.getByTitle('Settings'))
    expect(screen.queryByText('Coding agents')).toBeNull()
    expect(screen.getByText('Language')).toBeTruthy()
  })
})

describe('tafsir and recitation', () => {
  const shownPages = () => [...document.querySelectorAll<HTMLElement>('.mushaf-page')].map(page => Number(page.dataset['page']))
  const wordOf = (ayah: string) =>
    waitFor(() => {
      const word = document.querySelector<HTMLElement>(`.mushaf-word[data-ayah="${ayah}"]`)
      if (!word) {
        throw new Error(`no word of ${ayah}`)
      }

      return word
    })

  // Ayahs 3:8 and 3:9 on page 50, 3:10 on page 51, a word heard in each.
  const recitation: Recitation = {
    audio: 'https://audio.test/3.mp3',
    ayahs: [
      { ayah: 8, from: 0, to: 500, words: [{ position: 1, from: 0, to: 300 }] },
      { ayah: 9, from: 500, to: 1000, words: [{ position: 1, from: 500, to: 800 }] },
      { ayah: 10, from: 1000, to: 2000, words: [{ position: 1, from: 1000, to: 1500 }] },
    ],
  }

  const withLibrary = (library: Partial<Library> = {}) => {
    const base = platform()
    const full: Library = {
      tafsir: vi.fn(async (_, ayah) => ({ ayahs: [ayah], html: `<p>Tafsir of ${ayah.surah}:${ayah.ayah}</p>` })),
      translation: vi.fn(async ayah => `Meaning of ${ayah.surah}:${ayah.ayah}<sup foot_note=1>1</sup>`),
      recitation: vi.fn(async () => recitation),
      ...library,
    }

    return { ...base, library: full }
  }

  test('without a library there is no tafsir or recitation to offer', async () => {
    render(<Reader data={data} platform={platform()} settings={{ page: 50, spread: 'single' }} />)
    fireEvent.click(await wordOf('3:5'))
    expect(screen.queryByRole('menuitem', { name: /التفسير/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /استمع/ })).not.toBeInTheDocument()
  })

  test("an ayah's tafsir opens from its menu, in English with each ayah's meaning first", async () => {
    const where = withLibrary({
      tafsir: vi.fn(async () => ({
        ayahs: [
          { surah: 3, ayah: 5 },
          { surah: 3, ayah: 6 },
        ],
        html: '<h2>Allah knows all</h2><p>He knows <b>all</b>.</p><p>هُوَ ٱلَّذِى</p>',
      })),
    })
    render(<Reader data={data} platform={where} settings={{ page: 50, spread: 'single', language: 'en' }} />)
    fireEvent.click(await wordOf('3:5'))
    fireEvent.click(screen.getByRole('menuitem', { name: /Tafsir/ }))
    expect(await screen.findByRole('heading', { name: 'Allah knows all' })).toBeInTheDocument()
    expect(where.library.tafsir).toHaveBeenCalledWith('ibn-kathir-en', { surah: 3, ayah: 5 })
    expect(screen.getByText('Ayahs 5–6, explained together')).toBeInTheDocument()
    expect(screen.getByText('Meaning of 3:6')).toBeInTheDocument()
    // The footnote mark goes; the Arabic quoted finds its own direction.
    expect(document.querySelector('.tafsir sup')).toBeNull()
    expect(screen.getByText('هُوَ ٱلَّذِى')).toHaveAttribute('dir', 'auto')

    // The next ayah is the one after those explained together.
    fireEvent.click(screen.getByRole('button', { name: 'Next ayah' }))
    await waitFor(() => expect(where.library.tafsir).toHaveBeenLastCalledWith('ibn-kathir-en', { surah: 3, ayah: 7 }))
  })

  test('a tafsir that fails to load can be tried again', async () => {
    let fail = true
    const where = withLibrary({
      tafsir: vi.fn(async (_, ayah) => {
        if (fail) {
          fail = false
          throw new Error('offline')
        }

        return { ayahs: [ayah], html: '<p>الله لا إله إلا هو</p>' }
      }),
    })
    render(<Reader data={data} platform={where} settings={{ page: 50, spread: 'single' }} />)
    fireEvent.click(await wordOf('3:2'))
    fireEvent.keyDown(window, { key: 't' })
    fireEvent.click(await screen.findByRole('button', { name: /أعد المحاولة/ }))
    expect(await screen.findByText('الله لا إله إلا هو')).toBeInTheDocument()
    expect(where.library.tafsir).toHaveBeenCalledWith('muyassar', { surah: 3, ayah: 2 })
  })

  test('nothing but plain structure comes through from a source', async () => {
    const where = withLibrary({
      tafsir: vi.fn(async ayah => ({
        ayahs: [{ surah: 3, ayah: 5 }],
        html: `<p onclick="alert(1)">Plain<script>alert(1)</script><img src=x onerror="alert(1)"><a href="https://x.test">link</a></p>${String(ayah)}`,
      })),
    })
    render(<Reader data={data} platform={where} settings={{ page: 50, spread: 'single' }} />)
    fireEvent.click(await wordOf('3:5'))
    fireEvent.keyDown(window, { key: 't' })
    const text = await waitFor(() => {
      const body = document.querySelector('.tafsir-text')
      if (!body) {
        throw new Error('no tafsir yet')
      }

      return body
    })
    expect(text.querySelector('script, img, a, [onclick]')).toBeNull()
    expect(text.textContent).toContain('Plainlink')
  })

  test('a recitation lights the word heard, and turns the page when it reaches the next', async () => {
    // The audio as WebKit plays it: a seek before the length is known is dropped.
    const time = { now: 0, ready: 0 }
    let player: HTMLMediaElement | undefined
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) {
      player = this
      this.dispatchEvent(new Event('play'))
    })
    const readyState = vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockImplementation(() => time.ready)
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'))
    })
    const currentTime = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      configurable: true,
      get: () => time.now,
      set: (value: number) => {
        time.now = value
      },
    })
    try {
      const where = withLibrary()
      render(<Reader data={data} platform={where} settings={{ page: 50, spread: 'single', reciter: 'husary' }} />)
      fireEvent.click(await wordOf('3:9'))
      fireEvent.click(screen.getByRole('menuitem', { name: /استمع/ }))
      await waitFor(() => expect(play).toHaveBeenCalled())
      expect(where.library.recitation).toHaveBeenCalledWith('mahmoud-husary/r1', 3)
      expect(screen.getByRole('region', { name: 'التلاوة' })).toHaveTextContent('محمود خليل الحصري')

      // Dropped, the seek is made again once the length is known; 3:8 is never lit on the way.
      time.now = 0
      await act(() => new Promise(resolve => setTimeout(resolve, 50)))
      expect(document.querySelector('.mushaf-word.is-heard')).toBeNull()
      time.ready = 1
      act(() => {
        player?.dispatchEvent(new Event('loadedmetadata'))
      })

      const audio = await waitFor(() => {
        const heard = document.querySelector('.mushaf-word.is-heard')
        if (!heard) {
          throw new Error('no word heard yet')
        }

        return heard
      })
      expect(audio).toHaveAttribute('data-ayah', '3:9')

      // A second on: 3:10, on the next page.
      time.now = 1.2
      act(() => {
        player?.dispatchEvent(new Event('timeupdate'))
      })
      await waitFor(() => expect(shownPages()).toEqual([51]))
      await waitFor(() => expect(document.querySelector('.mushaf-word.is-heard')).toHaveAttribute('data-ayah', '3:10'))

      fireEvent.click(screen.getByRole('button', { name: 'أنهِ التلاوة' }))
      expect(screen.queryByRole('region', { name: 'التلاوة' })).not.toBeInTheDocument()
      expect(document.querySelector('.mushaf-word.is-heard')).toBeNull()
    } finally {
      // Unmounted while the stand-ins still play the part.
      cleanup()
      play.mockRestore()
      pause.mockRestore()
      readyState.mockRestore()
      if (currentTime) {
        Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', currentTime)
      }
    }
  })

  describe('the player', () => {
    // Three ayahs of 1 s each: what the audio plays is moved on by the test.
    const audio = { now: 0, isPaused: true, hasEnded: false, player: undefined as HTMLMediaElement | undefined }
    const spies: { mockRestore: () => void }[] = []
    const properties = ['currentTime', 'ended', 'readyState'] as const
    const kept = properties.map(name => [name, Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, name)] as const)
    beforeEach(() => {
      Object.assign(audio, { now: 0, isPaused: true, hasEnded: false })
      spies.push(
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) {
          audio.player = this
          audio.isPaused = false
          audio.hasEnded = false
          this.dispatchEvent(new Event('play'))
        }),
        vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
          audio.isPaused = true
          this.dispatchEvent(new Event('pause'))
        }),
      )
      const define = (name: string, descriptor: PropertyDescriptor) => Object.defineProperty(HTMLMediaElement.prototype, name, { configurable: true, ...descriptor })
      define('currentTime', { get: () => audio.now, set: (value: number) => Object.assign(audio, { now: value, hasEnded: false }) })
      define('ended', { get: () => audio.hasEnded })
      define('readyState', { get: () => 4 })
    })
    afterEach(() => {
      cleanup()
      spies.splice(0).forEach(spy => spy.mockRestore())
      kept.forEach(([name, descriptor]) => descriptor && Object.defineProperty(HTMLMediaElement.prototype, name, descriptor))
    })
    const reach = (seconds: number) => {
      audio.now = seconds
      act(() => void audio.player?.dispatchEvent(new Event('timeupdate')))
    }
    const timed = (ayahs: number[]): Recitation => ({ audio: 'https://audio.test/112.mp3', ayahs: ayahs.map(ayah => ({ ayah, from: ayah * 1000, to: ayah * 1000 + 1000, words: [] })) })
    const listenTo = async (ayah: string, ayahs = [1, 2, 3, 4]) => {
      const library = withLibrary({ recitation: vi.fn(async () => timed(ayahs)) })
      render(<Reader data={data} platform={library} settings={{ page: 604, spread: 'single' }} />)
      fireEvent.click(await wordOf(ayah))
      fireEvent.click(screen.getByRole('menuitem', { name: /استمع/ }))
      await waitFor(() => expect(audio.isPaused).toBe(false))

      return library
    }
    const player = () => screen.getByRole('region', { name: 'التلاوة' })
    const options = () => fireEvent.click(screen.getByRole('button', { name: 'خيارات الاستماع' }))

    test('a passage is heard whole, from its start, as often as asked, then it ends', async () => {
      await listenTo('112:3')
      expect(audio.now).toBe(3)
      options()
      fireEvent.click(screen.getByRole('button', { name: 'مقطع' }))
      fireEvent.change(screen.getByLabelText('من آية'), { target: { value: '2' } })
      await waitFor(() => expect(audio.now).toBe(2))
      fireEvent.click(screen.getByRole('button', { name: '٢' }))
      expect(player()).toHaveTextContent('٢')
      reach(3.5)
      expect(player()).toHaveTextContent('الإخلاص: ٣')
      reach(4.01)
      expect(audio.now).toBe(2)
      reach(4.01)
      expect(screen.queryByRole('region', { name: 'التلاوة' })).not.toBeInTheDocument()
      expect(audio.isPaused).toBe(true)
    })

    test('the last ayah said again as the audio ends is said once for each time asked', async () => {
      await listenTo('112:4')
      options()
      fireEvent.click(screen.getByRole('button', { name: 'الآية' }))
      fireEvent.click(screen.getByRole('button', { name: '٢' }))
      audio.hasEnded = true
      reach(5)
      // Sent back already, the end of the audio is told late.
      act(() => void audio.player?.dispatchEvent(new Event('ended')))
      expect(audio.now).toBe(4)
      expect(audio.isPaused).toBe(false)
      expect(player()).toHaveTextContent('الإخلاص: ٤')
    })

    test('paused, another reciter waits at the same ayah', async () => {
      const library = await listenTo('112:2')
      fireEvent.click(screen.getByRole('button', { name: 'أوقف مؤقتًا' }))
      fireEvent.click(screen.getByTitle('اختر القارئ'))
      fireEvent.click(screen.getAllByRole('button', { name: 'محمود خليل الحصري' })[0] as HTMLElement)
      await waitFor(() => expect(library.library.recitation).toHaveBeenLastCalledWith('mahmoud-husary/r1', 112))
      await act(async () => {})
      expect(audio.isPaused).toBe(true)
      expect(audio.now).toBe(2)
      fireEvent.click(screen.getByRole('button', { name: 'تابع التلاوة' }))
      expect(audio.isPaused).toBe(false)
    })

    test('while another reciter loads, play waits for them', async () => {
      const library = await listenTo('112:2')
      let load = (_: Recitation) => {}
      vi.mocked(library.library.recitation).mockImplementation(() => new Promise(resolve => (load = resolve)))
      fireEvent.click(screen.getByRole('button', { name: 'أوقف مؤقتًا' }))
      fireEvent.click(screen.getByTitle('اختر القارئ'))
      fireEvent.click(screen.getAllByRole('button', { name: 'محمود خليل الحصري' })[0] as HTMLElement)
      fireEvent.click(screen.getByRole('button', { name: 'تابع التلاوة' }))
      expect(audio.isPaused).toBe(true)
      await act(async () => load({ ...timed([1, 2, 3, 4]), audio: 'https://audio.test/husary.mp3' }))
      expect(audio.isPaused).toBe(false)
      expect(audio.player).toHaveAttribute('src', 'https://audio.test/husary.mp3')
    })

    test('a passage the recording does not have is said so, not played on without end', async () => {
      await listenTo('112:3', [1, 3, 4])
      options()
      fireEvent.click(screen.getByRole('button', { name: 'مقطع' }))
      fireEvent.change(screen.getByLabelText('من آية'), { target: { value: '2' } })
      fireEvent.change(screen.getByLabelText('إلى آية'), { target: { value: '2' } })
      expect(await screen.findByText(/هذه الآية ليست في تسجيل/)).toBeInTheDocument()
      expect(audio.isPaused).toBe(true)
    })

    test('an ayah a recording leaves out is passed over', async () => {
      await listenTo('112:2', [1, 3, 4])
      expect(audio.now).toBe(3)
    })
  })

  test('a reciter who has not recorded the surah says so, and offers the others', async () => {
    const where = withLibrary()
    // Ibrahim Al-Jebreen has 107 surahs, without Al-Ma'idah.
    render(<Reader data={data} platform={where} settings={{ page: 106, spread: 'single', reciter: 'ibrahim-jibreen/r1' }} />)
    fireEvent.click(await wordOf('5:1'))
    fireEvent.click(screen.getByRole('menuitem', { name: /استمع/ }))
    expect(await screen.findByText(/لا توجد سورة المائدة/)).toBeInTheDocument()
    expect(where.library.recitation).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'اختر القارئ' }))
    expect(screen.getByRole('complementary', { name: 'اختر القارئ' })).toBeInTheDocument()
  })

  test('opened again, the reader shows the ayah it stopped at', async () => {
    render(<Reader data={data} platform={platform()} settings={{ page: 50, spread: 'single', lastAyah: { surah: 3, ayah: 7 } }} />)
    await wordOf('3:7')
    expect(new Set([...document.querySelectorAll<HTMLElement>('.mushaf-word.is-active')].map(word => word.dataset['ayah']))).toEqual(new Set(['3:7']))
    expect(screen.getByText(/توقفت عند/)).toBeInTheDocument()
  })
})

describe('reciting from memory', () => {
  /** The ayah's words on the page, in order, without its end marker. */
  const wordsOf = (ayah: string) => [...document.querySelectorAll<HTMLElement>(`.mushaf-word[data-ayah="${ayah}"]:not(.mushaf-end)`)]

  /** A mic and model that hear what the test says. */
  const fakeRecite = (ready = true) => {
    const heard = new Set<(text: string, at?: Span) => void>()
    const hearing = new Set<(text: string) => void>()
    const ended = new Set<(error: string | null) => void>()
    const subscribe =
      <T,>(set: Set<T>) =>
      (listener: T) => {
        set.add(listener)

        return () => {
          set.delete(listener)
        }
      }
    const bridge = {
      model: vi.fn(async () => ({ ready, size: 175_209_680 })),
      download: vi.fn(async (onProgress: (bytes: number, total: number) => void) => {
        onProgress(50, 100)
        ready = true
      }),
      start: vi.fn<ReciteBridge['start']>(async () => {}),
      stop: vi.fn(async () => {
        setTimeout(() => ended.forEach(listener => listener(null)), 0)
      }),
      onHeard: subscribe(heard),
      onHearing: subscribe(hearing),
      onLevel: () => () => {},
      onEnded: subscribe(ended),
      chime: vi.fn(),
    } satisfies ReciteBridge

    return {
      bridge,
      hear: (text: string, at?: Span) => act(() => heard.forEach(listener => listener(text, at))),
      hearSoFar: (text: string) => act(() => hearing.forEach(listener => listener(text))),
      fail: (error: string) => act(() => ended.forEach(listener => listener(error))),
    }
  }

  const reciteFrom = async (ayah: string) => {
    await waitFor(() => expect(wordsOf(ayah).length).toBeGreaterThan(0))
    fireEvent.click(wordsOf(ayah)[0] as HTMLElement)
    fireEvent.click(screen.getByRole('menuitem', { name: /سمِّع من هنا/ }))
  }
  const begin = async () => {
    const button = await screen.findByRole('button', { name: 'ابدأ التسميع' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
  }
  const dock = () => screen.getByRole('region', { name: 'التسميع' })
  const review = () => screen.getByRole('complementary', { name: 'التسميع من الحفظ' })

  test('the text hides from the ayah on, and each word shows as it is heard: right, wrong or missed', async () => {
    const { bridge, hear } = fakeRecite()
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(bridge.start).toHaveBeenCalled())
    // The mic open, nothing heard yet: the moment to begin, said plainly.
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن: التسميع من'))
    expect(wordsOf('67:1').every(word => word.classList.contains('is-recite-hidden'))).toBe(true)
    expect(wordsOf('67:2').every(word => word.classList.contains('is-recite-hidden'))).toBe(true)

    // "وخلق" said for "وهو".
    hear('تَبَارَكَ الَّذِي بِيَدِهِ الْمُلْكُ وَخَلَقَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ')
    const first = wordsOf('67:1')
    expect(first.slice(0, 4).every(word => word.classList.contains('is-recite-ok'))).toBe(true)
    // An isolated substitution stays wrong, and the rest remains visible.
    expect(dock()).not.toHaveTextContent('ابدأ الآن')
    expect(wordsOf('67:1')[4]).toHaveClass('is-recite-wrong')
    expect(wordsOf('67:1')[4]).toHaveAttribute('title', 'سُمع: وخلق')
    expect(wordsOf('67:1').slice(5).every(word => word.classList.contains('is-recite-ok'))).toBe(true)
    expect(dock()).not.toHaveTextContent('قل الكلمة التي في الإطار')

    // "ليبلوكم" alone left out.
    hear('الذي خلق الموت والحياة أيكم أحسن عملا وهو العزيز الغفور')
    const second = wordsOf('67:2')
    expect(second[4]).toHaveClass('is-recite-missed')
    expect(second[5]).toHaveClass('is-recite-ok')
    expect(wordsOf('67:3').every(word => word.classList.contains('is-recite-hidden'))).toBe(true)

    // Stopped, it says how it went and shows the rest of the text again.
    fireEvent.click(screen.getByRole('button', { name: 'أنهِ التسميع' }))
    expect(bridge.stop).toHaveBeenCalled()
    await waitFor(() => expect(review()).toHaveTextContent('الآيات ١ إلى ٢'))
    expect(review()).toHaveTextContent('كلمة خطأ')
    expect(review()).toHaveTextContent('كلمة فائتة')
    expect(review()).toHaveTextContent('سُمع: وخلق')
    expect(wordsOf('67:3').some(word => word.classList.contains('is-recite-hidden'))).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'تم' }))
    expect(screen.queryByRole('complementary', { name: 'التسميع من الحفظ' })).not.toBeInTheDocument()
    expect(document.querySelector('[class*="is-recite-"]')).toBeNull()
  })

  test('a preview does not show or release the words past a confirmed gap', async () => {
    const { bridge, hear, hearSoFar } = fakeRecite()
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    hearSoFar('تبارك الذي بيده الملك وهو على كل شيء قدير')
    hear('تبارك الذي بيده الملك كل شيء قدير')
    const first = wordsOf('67:1')
    expect(first[4]).toHaveClass('is-recite-held')
    expect(first[4]).toHaveAttribute('aria-hidden', 'true')
    expect(first.slice(5).every(word => word.classList.contains('is-recite-hidden'))).toBe(true)
    expect(dock()).toHaveTextContent('قل الكلمة التي في الإطار')
    hear('الذي خلق الموت والحياة ليبلوكم')
    expect(wordsOf('67:2').every(word => word.classList.contains('is-recite-hidden'))).toBe(true)
    hear('وهو على كل شيء قدير')
    expect(wordsOf('67:1')[4]).toHaveClass('is-recite-missed')
    expect(wordsOf('67:1').slice(5).every(word => word.classList.contains('is-recite-ok'))).toBe(true)
  })

  test('words heard right show as they are said, before the pause; one cut off waits', async () => {
    const { bridge, hear, hearSoFar } = fakeRecite()
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(bridge.start).toHaveBeenCalled())
    const first = () => wordsOf('67:1').map(word => (word.classList.contains('is-recite-ok') ? 'ok' : 'hidden'))

    hearSoFar('تبارك الذي بيده الم')
    expect(first().slice(0, 4)).toEqual(['ok', 'ok', 'ok', 'hidden'])
    hearSoFar('تبارك الذي بيده الملك وهو على')
    expect(first().slice(0, 7)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'hidden'])

    // At the pause, the whole of it.
    hear('تبارك الذي بيده الملك وهو على كل شيء قدير')
    expect(first().every(grade => grade === 'ok')).toBe(true)
    // Recited right, there is nothing to alert.
    expect(document.querySelector('.recite-alert')).toBeNull()
    expect(bridge.chime).not.toHaveBeenCalled()
  })

  test('another ayah said in place of the next stops the recital at its first word, until it is said or shown', async () => {
    const { bridge, hear } = fakeRecite()
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(bridge.start).toHaveBeenCalled())

    hear('تبارك الذي بيده الملك وهو على كل شيء قدير')
    hear('قل هو الله أحد الله الصمد')
    const second = wordsOf('67:2')
    expect(second[0]).toHaveClass('is-recite-held')
    expect(second.slice(1).every(word => word.classList.contains('is-recite-hidden'))).toBe(true)
    expect(screen.getByRole('region', { name: 'التسميع' })).toHaveTextContent('قل الكلمة التي في الإطار')
    expect(document.querySelector('.recite-alert')).not.toBeNull()
    // Sounded by the app, as the page may not sound outside a click.
    expect(bridge.chime).toHaveBeenCalledTimes(1)

    hear('الذي خلق الموت والحياة')
    expect(wordsOf('67:2')[0]).toHaveClass('is-recite-ok')
    expect(document.querySelector('.is-recite-held')).toBeNull()

    // Missed again, and shown on asking: it need not be said to go on, and is not remembered.
    hear('أحسن عملا وهو')
    expect(wordsOf('67:2')[4]).toHaveClass('is-recite-held')
    fireEvent.click(wordsOf('67:2')[4] as HTMLElement)
    expect(wordsOf('67:2')[4]).toHaveClass('is-recite-helped')
    expect(document.querySelector('.is-recite-held')).toBeNull()
    hear('أيكم أحسن عملا وهو العزيز الغفور')
    expect(wordsOf('67:2').at(-2)).toHaveClass('is-recite-ok')
    expect(wordsOf('67:2')[4]).toHaveClass('is-recite-helped')
  })

  test('the first time, the model downloads before the mic opens', async () => {
    const { bridge } = fakeRecite(false)
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    const download = await screen.findByRole('button', { name: /حمِّل/ })
    expect(review()).toHaveTextContent('١٦٧ م.ب')
    fireEvent.click(download)
    // Downloaded, it waits to be asked: the reciter may not be ready.
    await begin()
    await waitFor(() => expect(bridge.start).toHaveBeenCalled())
    expect(bridge.download).toHaveBeenCalled()
  })

  test('the next word, or the ayah, is shown on asking, and never counted as right', async () => {
    const { bridge, hear } = fakeRecite()
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    hear('تبارك الذي')
    fireEvent.click(screen.getByRole('button', { name: 'الكلمة التالية' }))
    const first = wordsOf('67:1')
    expect(first[2]).toHaveClass('is-recite-shown', 'is-recite-helped')
    expect(first[3]).toHaveClass('is-recite-hidden')
    // Asked again before it is said, the word after.
    fireEvent.keyDown(window, { key: 'h' })
    expect(first[3]).toHaveClass('is-recite-shown')
    expect(first[4]).toHaveClass('is-recite-hidden')

    hear('بيده الملك وهو على كل شيء قدير')
    expect(first[2]).toHaveClass('is-recite-ok', 'is-recite-helped')
    expect(dock()).toHaveTextContent('بلا أخطاء')

    // The rest of the next ayah, read rather than recited: helped with, not a mistake.
    fireEvent.click(screen.getByRole('button', { name: 'أظهر الآية' }))
    expect(wordsOf('67:2').every(word => word.classList.contains('is-recite-shown'))).toBe(true)
    expect(wordsOf('67:3')[0]).toHaveClass('is-recite-hidden')
    hear('الذي خلق سبع سماوات طباقا ما ترى في خلق الرحمن من تفاوت')
    expect(dock()).toHaveTextContent('بلا أخطاء')
    expect(bridge.chime).not.toHaveBeenCalled()

    fireEvent.keyDown(window, { key: 'r' })
    await waitFor(() => expect(review()).toHaveTextContent('١٣ كلمة بمساعدة'))
    // The whole ayah shown is told of as one, not word by word.
    expect(within(screen.getByRole('region', { name: 'الملك: ٢' })).getAllByText('بمساعدة')).toHaveLength(1)
    expect(review()).not.toHaveTextContent('فائت')
  })

  test("reaching the range's last word ends the recital, and an ayah of its review can be recited again", async () => {
    const { bridge, hear } = fakeRecite()
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    fireEvent.change(await screen.findByLabelText('إلى آية'), { target: { value: '2' } })
    await begin()
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    // Outside the range nothing is hidden.
    expect(wordsOf('67:3')[0]).not.toHaveClass('is-recite-hidden')
    hear('تبارك الذي بيده الملك وخلق على كل شيء قدير')
    hear('وهو على كل شيء قدير')
    expect(bridge.stop).not.toHaveBeenCalled()
    hear('الذي خلق الموت والحياة ليبلوكم أيكم أحسن عملا وهو العزيز الغفور')
    expect(bridge.stop).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(review()).toHaveTextContent('كلمة خطأ'))

    fireEvent.click(screen.getByRole('button', { name: 'أعد تسميع الآية' }))
    await waitFor(() => expect(bridge.start).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    expect(wordsOf('67:2')[0]).not.toHaveClass('is-recite-hidden')
    hear('تبارك الذي بيده الملك وهو على كل شيء قدير')
    // The first result stands; beside it, how it went this time.
    await waitFor(() => expect(review()).toHaveTextContent('أصبت هذه المرة'))
    expect(review()).toHaveTextContent('كلمة خطأ')
  })

  test("each ayah's first word can show from the start, and says nothing of what is remembered", async () => {
    const { bridge, hear } = fakeRecite()
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single', reciteFirstWords: true }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    expect(wordsOf('67:3')[0]).toHaveClass('is-recite-shown')
    expect(wordsOf('67:3')[1]).toHaveClass('is-recite-hidden')
    hear('تبارك الذي بيده الملك وهو على كل شيء قدير')
    expect(dock()).not.toHaveTextContent('بمساعدة')
    fireEvent.keyDown(window, { key: 'r' })
    await waitFor(() => expect(review()).toHaveTextContent('٨ كلمات صحيحة'))
    // Stopped short of the range's end, it is not all of it that was flawless.
    expect(review()).toHaveTextContent('بلا خطأ فيما سمّعت')
  })

  test('an ayah recited again and stopped before its mistake is not set right', async () => {
    const { bridge, hear } = fakeRecite()
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    hear('تبارك الذي بيده الملك وخلق على كل شيء قدير')
    fireEvent.keyDown(window, { key: 'r' })
    fireEvent.click(await screen.findByRole('button', { name: 'أعد تسميع الآية' }))
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    hear('تبارك الذي')
    fireEvent.keyDown(window, { key: 'r' })
    await waitFor(() => expect(review()).toHaveTextContent('سُمع: وخلق'))
    expect(review()).not.toHaveTextContent('أصبت هذه المرة')
  })

  test('given up while its mic opens, a recital leaves the next one its own', async () => {
    const { bridge, hear } = fakeRecite()
    const opened: (() => void)[] = []
    bridge.start.mockImplementation(() => new Promise<void>(resolve => opened.push(resolve)))
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(opened).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'أنهِ التسميع' }))
    expect(screen.queryByRole('region', { name: 'التسميع' })).not.toBeInTheDocument()

    await reciteFrom('67:2')
    await begin()
    // The first mic is waited for, and closed, before the second is asked for.
    expect(bridge.start).toHaveBeenCalledTimes(1)
    await act(async () => opened[0]?.())
    expect(bridge.stop).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(opened).toHaveLength(2))
    await act(async () => opened[1]?.())
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    hear('الذي خلق الموت')
    expect(wordsOf('67:2')[2]).toHaveClass('is-recite-ok')
  })

  /** Reciting 67:1, with the settings given. */
  const reciting = async (settings: object = {}) => {
    const fake = fakeRecite()
    render(<Reader data={data} platform={{ ...platform(), recite: fake.bridge }} settings={{ page: 562, spread: 'single', ...settings }} />)
    await reciteFrom('67:1')
    fireEvent.change(await screen.findByLabelText('إلى آية'), { target: { value: '1' } })
    await begin()
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))

    return fake
  }

  test('an opening heard at a cut cannot finish a range on preview words alone', async () => {
    const { bridge, hear, hearSoFar } = await reciting()
    const verse = 'تبارك الذي بيده الملك وهو على كل شيء قدير'
    hearSoFar(verse)
    hear('أعوذ بالله من الشيطان الرجيم بسم الله الرحمن الرحيم')
    expect(bridge.stop).not.toHaveBeenCalled()
    hear('… ' + verse)
    expect(bridge.stop).toHaveBeenCalledTimes(1)
  })

  test('a word gone past stays hidden until the pause; one that showed and was then not heard was read, not remembered', async () => {
    const { hear, hearSoFar } = await reciting()
    hearSoFar('تبارك الذي الملك وهو على كل')
    expect(wordsOf('67:1')[2]).toHaveClass('is-recite-hidden')
    expect(wordsOf('67:1')[0]).toHaveClass('is-recite-ok')
    // At the pause, none of it was heard.
    hear('')
    hear('تبارك الذي بيده الملك وهو على كل شيء قدير')
    await waitFor(() => expect(review()).toHaveTextContent(/كلم.* بمساعدة/))
    expect(review()).not.toHaveTextContent('أحسنت')
  })

  test('an ayah set right, then said wrong, is not right any more', async () => {
    const { hear } = await reciting()
    hear('تبارك الذي بيده الملك وخلق على كل شيء قدير')
    hear('وهو على كل شيء قدير')
    fireEvent.click(await screen.findByRole('button', { name: 'أعد تسميع الآية' }))
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    hear('تبارك الذي بيده الملك وهو على كل شيء قدير')
    await waitFor(() => expect(review()).toHaveTextContent('أصبت هذه المرة'))
    fireEvent.click(screen.getByRole('button', { name: 'أعد تسميع الآية' }))
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    hear('قل هو الله أحد')
    fireEvent.keyDown(window, { key: 'r' })
    await waitFor(() => expect(review()).toHaveTextContent('سُمع: وخلق'))
    expect(review()).not.toHaveTextContent('أصبت هذه المرة')
  })

  test("an ayah recited again is given no first word: it is said with no help", async () => {
    const { hear } = await reciting({ reciteFirstWords: true })
    hear('كتاب الذي بيده الملك وهو على كل شيء قدير')
    fireEvent.click(await screen.findByRole('button', { name: 'أعد تسميع الآية' }))
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    expect(wordsOf('67:1')[0]).toHaveClass('is-recite-hidden')
    hear('تبارك الذي بيده الملك وهو على كل شيء قدير')
    await waitFor(() => expect(review()).toHaveTextContent('أصبت هذه المرة'))
  })

  test('a word put in is told, and spoils the praise', async () => {
    const { hear } = await reciting()
    hear('تبارك الذي بيده كتاب الملك وهو على كل شيء قدير')
    await waitFor(() => expect(review()).toHaveTextContent('سُمع ما ليس هنا: «كتاب»'))
    expect(review()).not.toHaveTextContent('أحسنت')
  })

  test('only another ayah heard is said so, not that nothing was', async () => {
    const { hear } = await reciting()
    hear('قل هو الله أحد')
    fireEvent.keyDown(window, { key: 'r' })
    await waitFor(() => expect(review()).toHaveTextContent('لم تطابق التلاوة هذا المقطع'))
  })

  test('a mic that fails as it opens does not leave the dock waiting', async () => {
    const { bridge, fail } = fakeRecite()
    let open = () => {}
    bridge.start.mockImplementation(() => new Promise<void>(resolve => (open = resolve)))
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(bridge.start).toHaveBeenCalled())
    fail('no input device')
    await act(async () => open())
    expect(await screen.findByRole('alert')).toHaveTextContent('no input device')
    expect(screen.queryByRole('region', { name: 'التسميع' })).not.toBeInTheDocument()
  })

  test('a mic that is refused is said so in the reader’s own words, and the range kept', async () => {
    const { bridge } = fakeRecite()
    bridge.start.mockRejectedValue('the microphone is not allowed: turn it on in Settings')
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:3')
    fireEvent.change(await screen.findByLabelText('إلى آية'), { target: { value: '4' } })
    await begin()
    expect(await screen.findByRole('alert')).toHaveTextContent('الميكروفون غير مسموح للمصحف')
    expect(screen.getByLabelText('من آية')).toHaveValue('3')
    expect(screen.getByLabelText('إلى آية')).toHaveValue('4')
  })

  test('an ayah recited again, given up as its mic opens, leaves the review as it was', async () => {
    const { bridge, hear } = await reciting()
    hear('تبارك الذي بيده الملك وخلق على كل شيء قدير')
    hear('وهو على كل شيء قدير')
    const again = await screen.findByRole('button', { name: 'أعد تسميع الآية' })
    bridge.start.mockImplementation(() => new Promise<void>(() => {}))
    fireEvent.click(again)
    await waitFor(() => expect(dock()).toHaveTextContent('انتظر'))
    // The key gives it up, as the button does.
    fireEvent.keyDown(window, { key: 'r' })
    await waitFor(() => expect(review()).toHaveTextContent('سُمع: وخلق'))
    expect(review()).toHaveTextContent('كلمة خطأ')
  })

  test('a recital cut off by a failure is not praised', async () => {
    const { bridge, hear, fail } = fakeRecite()
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
    hear('تبارك الذي بيده الملك')
    fail('the microphone was taken')
    await waitFor(() => expect(review()).toHaveTextContent('the microphone was taken'))
    expect(review()).not.toHaveTextContent('بلا خطأ')
  })

  test('a mic that will not open says why, in place of a recital', async () => {
    const { bridge } = fakeRecite()
    bridge.start.mockRejectedValueOnce('no microphone found')
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    expect(await screen.findByRole('alert')).toHaveTextContent('no microphone found')
    expect(document.querySelector('.is-recite-hidden')).toBeNull()
  })

  describe('kept on the device', () => {
    const reciteKept = async (settings: Partial<Settings> = {}) => {
      const kept = {
        list: vi.fn(async (): Promise<{ id: string; review: unknown }[]> => []),
        save: vi.fn(async (_id: string, _review: unknown) => {}),
        remove: vi.fn(async (_id: string) => {}),
        sound: vi.fn(async (_id: string, { from, to }: Span) => new Int16Array(Math.round((to - from) * 16_000)).fill(900).buffer as ArrayBuffer),
      }
      const fake = fakeRecite()
      fake.bridge.start.mockImplementation(async (keep, into) => (keep ? (into ?? '1766650000000') : null))
      const where = { ...platform(), library: { tafsir: vi.fn(), recitation: vi.fn(async () => { throw new Error('offline') }) } as unknown as Library, recite: { ...fake.bridge, kept } }
      const { unmount } = render(<Reader data={data} platform={where} settings={{ page: 562, spread: 'single', ...settings }} />)
      await reciteFrom('67:1')
      fireEvent.change(await screen.findByLabelText('إلى آية'), { target: { value: '2' } })
      await begin()
      await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))

      return { ...fake, kept, where, unmount }
    }

    test('each ayah is heard again from where it was recited, and beside the reciter', async () => {
      const played = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
      URL.createObjectURL = vi.fn(() => 'blob:mine')
      URL.revokeObjectURL = vi.fn()
      const { bridge, hear, kept } = await reciteKept()
      expect(bridge.start).toHaveBeenCalledWith(true, undefined)
      hear('تبارك الذي بيده الملك وهو على كل شيء قدير', { from: 1, to: 7 })
      // A word missed, then the ayah again from its start: its sound is the last of the two.
      hear('الذي خلق الموت والحياة أيكم أحسن عملا', { from: 8, to: 13 })
      hear('الذي خلق الموت والحياة ليبلوكم أيكم أحسن عملا وهو العزيز الغفور', { from: 15, to: 24 })
      await waitFor(() => expect(review()).toHaveTextContent('كلمة فائتة'))
      expect(kept.save).toHaveBeenLastCalledWith('1766650000000', expect.objectContaining({ v: 1, range: { surah: 67, from: 1, to: 2 } }))

      // The ayah with a mistake first, and open; then the others, folded away until asked for.
      expect(screen.getByRole('button', { name: 'قارن بالقارئ' })).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: 'تلاوتي' })).toHaveLength(1)
      fireEvent.click(screen.getByRole('button', { name: 'بقية الآيات (١)' }))
      const mine = screen.getAllByRole('button', { name: 'تلاوتي' })
      expect(mine).toHaveLength(2)
      fireEvent.click(mine[0] as HTMLElement)
      await waitFor(() => expect(played).toHaveBeenCalled())
      expect(kept.sound).toHaveBeenLastCalledWith('1766650000000', { from: 15, to: 24 })
      fireEvent.click(screen.getByRole('button', { name: 'أوقف تلاوتي' }))
      fireEvent.click(mine[1] as HTMLElement)
      await waitFor(() => expect(kept.sound).toHaveBeenLastCalledWith('1766650000000', { from: 1, to: 7 }))
      // One ayah open at a time.
      const place = (ayah: string) => screen.getByRole('region', { name: ayah })
      fireEvent.click(within(place('الملك: ١')).getByRole('button', { expanded: false }))
      expect(within(place('الملك: ١')).getByRole('button', { name: 'قارن بالقارئ' })).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: 'قارن بالقارئ' })).toHaveLength(1)
      played.mockRestore()
    })

    test('a recital kept is opened again, and deleted only when asked twice', async () => {
      const { hear, kept, where, unmount } = await reciteKept()
      hear('تبارك الذي بيده الملك وهو على كل شيء قدير الذي خلق الموت والحياة ليبلوكم أيكم أحسن عملا وهو العزيز الغفور', { from: 1, to: 16 })
      await waitFor(() => expect(kept.save).toHaveBeenCalled())
      // As it comes back from the device.
      const saved = JSON.parse(JSON.stringify(kept.save.mock.lastCall?.[1])) as unknown
      unmount()
      kept.list.mockResolvedValue([{ id: '1766650000000', review: saved }, { id: '1', review: { v: 9 } }])
      render(<Reader data={data} platform={where} settings={{ page: 1, spread: 'single' }} />)
      fireEvent.click(screen.getByRole('button', { name: 'التسميع' }))
      // Told of beside the new recital, with how many there are.
      fireEvent.click(await screen.findByRole('tab', { name: 'تسميعاتي (١)' }))
      fireEvent.click(screen.getByRole('button', { name: /الملك، الآيات ١ إلى ٢/ }))
      expect(review()).toHaveTextContent('أحسنت')
      expect(screen.getAllByRole('button', { name: 'تلاوتي' })).toHaveLength(2)
      // Opened at its own page.
      expect(wordsOf('67:1')[0]).toHaveClass('is-recite-ok')

      // Back to those kept, not to a new one.
      fireEvent.click(screen.getByRole('button', { name: 'رجوع' }))
      expect(screen.getByRole('tab', { name: 'تسميعاتي (١)' })).toHaveAttribute('aria-selected', 'true')
      fireEvent.click(await screen.findByRole('button', { name: 'احذف هذا التسميع' }))
      expect(kept.remove).not.toHaveBeenCalled()
      // Not deleted, it stays on the list, and that is said.
      kept.remove.mockRejectedValueOnce(new Error('busy'))
      fireEvent.click(screen.getByRole('button', { name: 'احذفه نهائيًا' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('تعذّر حذف التسميع')
      fireEvent.click(screen.getByRole('button', { name: 'احذف هذا التسميع' }))
      fireEvent.click(screen.getByRole('button', { name: 'احذفه نهائيًا' }))
      expect(kept.remove).toHaveBeenLastCalledWith('1766650000000')
      expect(await screen.findByText('لا تسميعات محفوظة بعد')).toBeInTheDocument()
    })

    test('once done, it is said where the recital went, if it was kept', async () => {
      const { hear, kept, ...fake } = await reciteKept()
      const recital = 'تبارك الذي بيده الملك وهو على كل شيء قدير الذي خلق الموت والحياة ليبلوكم أيكم أحسن عملا وهو العزيز الغفور'
      hear(recital, { from: 1, to: 16 })
      await waitFor(() => expect(kept.save).toHaveBeenCalled())
      kept.list.mockResolvedValue([{ id: '1766650000000', review: JSON.parse(JSON.stringify(kept.save.mock.lastCall?.[1])) as unknown }])
      fireEvent.click(screen.getByRole('button', { name: 'تم' }))
      expect(screen.getByText('حُفظ التسميع في «تسميعاتي»')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'عرض' }))
      expect(await screen.findByRole('button', { name: /الملك، الآيات ١ إلى ٢/ })).toBeInTheDocument()

      // One that could not be kept is not said to be.
      kept.save.mockRejectedValue(new Error('full'))
      fake.bridge.start.mockResolvedValue('1766650000001')
      fireEvent.click(screen.getByRole('tab', { name: 'تسميع جديد' }))
      fireEvent.change(await screen.findByLabelText('إلى آية'), { target: { value: '2' } })
      fireEvent.click(screen.getByRole('button', { name: 'ابدأ التسميع' }))
      await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
      const told = screen.queryAllByText('حُفظ التسميع في «تسميعاتي»').length
      hear(recital, { from: 1, to: 16 })
      expect(await screen.findByText('تعذّر حفظ هذا التسميع على الجهاز')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'تم' }))
      expect(screen.queryAllByText('حُفظ التسميع في «تسميعاتي»').length).toBeLessThanOrEqual(told)
    })

    test('an ayah set right is told of as corrected; kept again in vain, it is not said to be saved', async () => {
      const { bridge, hear, kept } = await reciteKept()
      hear('تبارك الذي بيده الملك وخلق على كل شيء قدير', { from: 1, to: 5 })
      hear('وهو على كل شيء قدير', { from: 6, to: 9 })
      hear('الذي خلق الموت والحياة ليبلوكم أيكم أحسن عملا وهو العزيز الغفور', { from: 10, to: 20 })
      await waitFor(() => expect(kept.save).toHaveBeenCalledTimes(1))
      kept.save.mockRejectedValue(new Error('full'))
      fireEvent.click(screen.getByRole('button', { name: 'أعد تسميع الآية' }))
      await waitFor(() => expect(bridge.start).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(dock()).toHaveTextContent('ابدأ الآن'))
      hear('تبارك الذي بيده الملك وهو على كل شيء قدير', { from: 21, to: 27 })
      await waitFor(() => expect(review()).toHaveTextContent('صُحّحت آية'))
      expect(await screen.findByText('تعذّر حفظ هذا التسميع على الجهاز')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'تم' }))
      expect(screen.queryByText('حُفظ التسميع في «تسميعاتي»')).not.toBeInTheDocument()
    })

    test('the ayahs chosen stay while those kept are looked at, and the arrows go between the two, not the pages', async () => {
      render(<Reader data={data} platform={{ ...platform(), recite: { ...fakeRecite().bridge, kept: { list: async () => [], save: vi.fn(), remove: vi.fn(), sound: vi.fn() } } }} settings={{ page: 562, spread: 'single' }} />)
      await reciteFrom('67:1')
      fireEvent.change(await screen.findByLabelText('إلى آية'), { target: { value: '5' } })
      fireEvent.keyDown(screen.getByRole('tab', { name: 'تسميع جديد' }), { key: 'ArrowLeft' })
      expect(await screen.findByText('لا تسميعات محفوظة بعد')).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'تسميعاتي' })).toHaveFocus()
      expect(wordsOf('67:1').length).toBeGreaterThan(0)
      fireEvent.click(screen.getByRole('tab', { name: 'تسميع جديد' }))
      expect(screen.getByLabelText('إلى آية')).toHaveValue('5')
    })

    test('a recording that comes to nothing is let go of: finished with no word said, or given up', async () => {
      const { kept, hear } = await reciteKept()
      hear('قل هو الله أحد', { from: 1, to: 4 })
      fireEvent.click(screen.getByRole('button', { name: 'أنهِ التسميع' }))
      await waitFor(() => expect(kept.remove).toHaveBeenCalledWith('1766650000000'))
      expect(kept.save).not.toHaveBeenCalled()
    })

    test('turned off, no voice is kept, of an ayah recited again neither', async () => {
      const { bridge, hear, kept, where, unmount } = await reciteKept()
      hear('تبارك الذي بيده الملك وخلق على كل شيء قدير', { from: 1, to: 5 })
      hear('وهو على كل شيء قدير', { from: 6, to: 9 })
      hear('الذي خلق الموت والحياة ليبلوكم أيكم أحسن عملا وهو العزيز الغفور', { from: 10, to: 20 })
      await waitFor(() => expect(kept.save).toHaveBeenCalled())
      kept.list.mockResolvedValue([{ id: '1766650000000', review: JSON.parse(JSON.stringify(kept.save.mock.lastCall?.[1])) as unknown }])
      unmount()
      render(<Reader data={data} platform={where} settings={{ page: 562, spread: 'single', reciteKeep: false }} />)
      fireEvent.click(screen.getByRole('button', { name: 'التسميع' }))
      fireEvent.click(await screen.findByRole('tab', { name: 'تسميعاتي (١)' }))
      fireEvent.click(await screen.findByRole('button', { name: /الملك، الآيات ١ إلى ٢/ }))
      fireEvent.click(screen.getByRole('button', { name: 'أعد تسميع الآية' }))
      await waitFor(() => expect(bridge.start).toHaveBeenCalledTimes(2))
      expect(bridge.start).toHaveBeenLastCalledWith(false, undefined)
    })

    test('gone on past the last ayah chosen, in the same breath, is no mistake', async () => {
      const { hear } = await reciteKept()
      hear('تبارك الذي بيده الملك وهو على كل شيء قدير', { from: 1, to: 7 })
      hear('الذي خلق الموت والحياة ليبلوكم أيكم أحسن عملا وهو العزيز الغفور الذي خلق سبع سماوات', { from: 8, to: 20 })
      await waitFor(() => expect(review()).toHaveTextContent('أحسنت'))
    })
  })

  test('the next word is there to ask for while the mic is still opening', async () => {
    const { bridge } = fakeRecite()
    bridge.start.mockImplementation(() => new Promise<void>(() => {}))
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(dock()).toHaveTextContent('انتظر'))
    fireEvent.click(screen.getByRole('button', { name: 'الكلمة التالية' }))
    expect(wordsOf('67:1')[0]).toHaveClass('is-recite-shown')
    expect(wordsOf('67:1')[1]).toHaveClass('is-recite-next')
  })

  test('the R key gives up a mic still opening, and what it says after is not of the practice begun since', async () => {
    const { bridge, fail, hear } = fakeRecite()
    let open = () => {}
    bridge.start.mockImplementation(() => new Promise<void>(resolve => (open = resolve)))
    render(<Reader data={data} platform={{ ...platform(), recite: bridge }} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    await begin()
    await waitFor(() => expect(bridge.start).toHaveBeenCalled())
    fireEvent.keyDown(window, { key: 'r' })
    expect(screen.queryByRole('region', { name: 'التسميع' })).not.toBeInTheDocument()
    await reciteFrom('67:1')
    fireEvent.click(screen.getByRole('button', { name: 'راجع بلا ميكروفون' }))
    await waitFor(() => expect(dock()).toHaveTextContent('اضغط لتظهر الكلمة التالية'))
    await act(async () => open())
    hear('تبارك الذي')
    fail('closed')
    expect(dock()).toHaveTextContent('اضغط لتظهر الكلمة التالية')
    expect(wordsOf('67:1')[0]).toHaveClass('is-recite-hidden')
    // An ayah being recited has no menu to copy it from.
    fireEvent.click(wordsOf('67:2')[3] as HTMLElement)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  test('without a mic, the reciter shows each word themself, by the button or by touching its place', async () => {
    render(<Reader data={data} platform={platform()} settings={{ page: 562, spread: 'single' }} />)
    await reciteFrom('67:1')
    expect(screen.queryByRole('button', { name: 'ابدأ التسميع' })).not.toBeInTheDocument()
    fireEvent.change(await screen.findByLabelText('إلى آية'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'راجع بلا ميكروفون' }))
    await waitFor(() => expect(wordsOf('67:1')[0]).toHaveClass('is-recite-next'))
    fireEvent.click(screen.getByRole('button', { name: 'الكلمة التالية' }))
    expect(wordsOf('67:1')[0]).not.toHaveClass('is-recite-hidden')
    // Every word is one shown here: none is marked as help.
    expect(wordsOf('67:1')[0]).not.toHaveClass('is-recite-helped')
    fireEvent.click(wordsOf('67:1')[1] as HTMLElement)
    expect(wordsOf('67:1')[1]).not.toHaveClass('is-recite-hidden')
    expect(wordsOf('67:1')[2]).toHaveClass('is-recite-next')
    fireEvent.click(screen.getByRole('button', { name: 'أظهر الآية' }))
    expect(dock()).toHaveTextContent('تمّ المقطع')
    expect(screen.getByRole('button', { name: 'الكلمة التالية' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'أنهِ التسميع' }))
    expect(wordsOf('67:1')[0]).not.toHaveClass('is-recite-ok')
  })
})

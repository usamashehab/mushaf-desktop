import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'

import {
  bookmarksOn,
  clampPage,
  countPage,
  findBookmark,
  localDay,
  migrateSettings,
  spreadOf,
  toggleBookmark,
  turn,
  type AyahRef,
  type Settings,
  type Theme,
  type ThemeChoice,
} from '@mushaf/core'
import { BookMarked, Bookmark, BookOpen, ChevronLeft, ChevronRight, Columns2, Contrast, Minus, Moon, Plus, RectangleVertical, Settings2, Sun, SunMoon } from 'lucide-react'

import { AgentAlerts, AgentChip, useAgents, useOpenPlace } from './Agents.tsx'
import { Book } from './Book.tsx'

import { AyahMenu, PageSlider, Toasts, WirdRing, type Picked, type ToastMessage } from './Chrome.tsx'
import { ReaderContext, digitsFor, type ReaderState } from './context.tsx'
import { loadFont } from './fonts.ts'
import { fitFontSize, fitPhone, prefersSpread } from './geometry.ts'
import { stringsFor } from './i18n.ts'
import { useMedia, usePhone } from './media.ts'
import { MushafPage, SURAH_NAMES_FAMILY } from './MushafPage.tsx'
import type { MoveKind, Platform, ReaderData } from './platform.ts'
import { RecitationBar, useRecitation } from './Recitation.tsx'
import { ReciteBar, useRecite, type WordMark } from './Recite.tsx'
import { SearchBox } from './SearchBox.tsx'
import { SidePanel, type PanelTab } from './SidePanel.tsx'
import { rustle } from './sound.ts'

const THEMES: ThemeChoice[] = ['day', 'sepia', 'night', 'auto']
const ZOOM_STEP = 0.1
/** A page counts as read once it has been in view this long. */
const READ_MS = 20_000
/** In focus mode, the bars fade once the mouse and keys have rested this long. */
const CALM_MS = 3000
const SYSTEM_DARK = '(prefers-color-scheme: dark)'

/** True once the mouse and keys have rested `ms`, while `enabled`. */
function useIdle(ms: number, enabled: boolean) {
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let timer = setTimeout(() => setIdle(true), ms)
    const wake = () => {
      setIdle(false)
      clearTimeout(timer)
      timer = setTimeout(() => setIdle(true), ms)
    }
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const
    for (const event of events) {
      window.addEventListener(event, wake, { passive: true })
    }

    return () => {
      clearTimeout(timer)
      setIdle(false)
      for (const event of events) {
        window.removeEventListener(event, wake)
      }
    }
  }, [ms, enabled])

  return idle
}

/** Watches an element's size. */
function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) {
      return
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
      }
    })
    observer.observe(element)

    return () => observer.disconnect()
  }, [])

  return [ref, size] as const
}

/** px a press travels before it is a drag, and a sideways drag before it turns the page. */
const DRAG_PX = 8
const SWIPE_PX = 48

/**
 * A press dragged sideways turns the page, by how far it went (`onSwipe(dx)`);
 * dragged up or down it selects text as before. `dragged` tells the click that ends
 * a drag from a click.
 */
function useSwipe(onSwipe: (dx: number) => void) {
  const dragged = useRef(false)
  const latest = useRef(onSwipe)
  latest.current = onSwipe
  const stop = useRef<() => void>(undefined)
  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    stop.current?.()
    dragged.current = false
    if (event.button !== 0 || (event.target as Element).closest('button, input, select, a')) {
      return
    }
    const view = event.currentTarget
    const startX = event.clientX
    const startY = event.clientY
    let sideways: boolean | undefined
    const move = (e: PointerEvent) => {
      const dx = e.clientX - startX
      const dy = e.clientY - startY
      if (sideways === undefined) {
        if (Math.hypot(dx, dy) < DRAG_PX) {
          return
        }
        dragged.current = true
        sideways = Math.abs(dx) > Math.abs(dy)
        view.classList.toggle('is-swiping', sideways)
      }
      if (sideways) {
        window.getSelection()?.removeAllRanges()
      }
    }
    // Swiping, the browser should not go on growing a selection.
    const hold = (e: MouseEvent) => sideways && e.preventDefault()
    const up = (e: PointerEvent) => {
      end()
      const dx = e.clientX - startX
      if (sideways && Math.abs(dx) >= SWIPE_PX) {
        window.getSelection()?.removeAllRanges()
        latest.current(dx)
      }
    }
    const end = () => {
      view.classList.remove('is-swiping')
      window.removeEventListener('pointermove', move)
      window.removeEventListener('mousemove', hold)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', end)
      stop.current = undefined
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('mousemove', hold)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', end)
    stop.current = end
  }, [])

  return { onPointerDown, dragged }
}

/** How long a finger rests on an ayah before its menu opens, in ms. */
const HOLD_MS = 450

/** A finger held still calls `onHold` where it rests; `held` tells the click that may end it from a tap. */
function useHold(onHold: (target: Element, x: number, y: number) => void) {
  const held = useRef(false)
  const latest = useRef(onHold)
  latest.current = onHold
  const stop = useRef<() => void>(undefined)
  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    stop.current?.()
    held.current = false
    const { clientX: x, clientY: y } = event
    const target = event.target as Element
    const timer = setTimeout(() => {
      end()
      held.current = true
      latest.current(target, x, y)
    }, HOLD_MS)
    const move = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) >= DRAG_PX) {
        end()
      }
    }
    const end = () => {
      clearTimeout(timer)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      stop.current = undefined
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    stop.current = end
  }, [])

  return { onPointerDown, held }
}

/** Sideways wheel travel, in px, that turns the page; and the pause that ends a gesture. */
const WHEEL_PX = 60
const WHEEL_REST_MS = 250

/**
 * A sideways swipe of two fingers on a touchpad turns the page, once a gesture:
 * the scrolling that coasts on after it does not turn another. The wheel scrolls
 * as before when the page is zoomed wider than the view.
 */
function useWheelSwipe(target: RefObject<HTMLElement | null>, onSwipe: (dx: number) => void) {
  const latest = useRef(onSwipe)
  latest.current = onSwipe
  useEffect(() => {
    const element = target.current
    if (!element) {
      return
    }
    let travel = 0
    let turned = false
    let rest: ReturnType<typeof setTimeout> | undefined
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) || element.scrollWidth > element.clientWidth) {
        return
      }
      event.preventDefault()
      clearTimeout(rest)
      rest = setTimeout(() => {
        travel = 0
        turned = false
      }, WHEEL_REST_MS)
      if (turned) {
        return
      }
      travel += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaX * 16 : event.deltaX
      if (Math.abs(travel) >= WHEEL_PX) {
        turned = true
        // Fingers moving right scroll leftward (deltaX < 0), as dragging the page right does.
        latest.current(-travel)
      }
    }
    element.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      clearTimeout(rest)
      element.removeEventListener('wheel', onWheel)
    }
  }, [target])
}

/** Narrower than this, the page takes the whole width: no room for the turn buttons beside it. */
const NARROW_PX = 560
/** Room either side of the page for the turn buttons, in px. */
const TURN_ROOM = 96

export interface ReaderProps {
  data: ReaderData
  platform: Platform
  /** Settings as stored; migrated on the way in. */
  settings: unknown
  /** A page or ayah to open at, overriding the saved page (from `mushaf open 2:255`). */
  openAt?: { page: number; ayah?: AyahRef } | undefined
  /** Shown above the pages: an agent's "finished" banner, for one. */
  banner?: ReactNode
  /**
   * Called with the last page in view each time it changes, and once at the
   * start (as a jump): whether the reader turned to it or went straight there
   * (search, the index, a bookmark, the slider, Home and End).
   */
  onNavigate?: (page: number, kind: MoveKind) => void
}

/** The whole reader: pages, turning, search and go to, the index, bookmarks, themes, zoom, focus and the wird. */
export function Reader({ data, platform, settings: stored, openAt, banner, onNavigate }: ReaderProps) {
  const [settings, setSettings] = useState<Settings>(() => migrateSettings(stored))
  const [active, setActive] = useState<AyahRef>()
  const [picked, setPicked] = useState<Picked>()
  const [panel, setPanel] = useState<PanelTab>()
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const [searchFocus, setSearchFocus] = useState(0)
  const [tafsirAyah, setTafsirAyah] = useState<AyahRef>()
  const [viewRef, view] = useSize<HTMLDivElement>()
  // On a phone the page has the screen to itself; a tap brings the bars, and another sends them away.
  const isPhone = usePhone()
  const [barsUp, setBarsUp] = useState(false)
  const t = stringsFor(settings.language)
  const n = useMemo(() => digitsFor(settings.language), [settings.language])
  const lineEm = data.layout.lineEm
  const systemDark = useMedia(SYSTEM_DARK)
  const theme: Theme = settings.theme === 'auto' ? (systemDark ? 'night' : 'day') : settings.theme

  const update = useCallback((change: (current: Settings) => Settings) => setSettings(current => change(current)), [])
  const setPage = useCallback((page: number) => update(current => ({ ...current, page: clampPage(page) })), [update])

  const toast = useCallback((message: string, action?: { label: string; run: () => void }) => {
    const id = Date.now() + Math.random()
    setToasts(current => [...current.slice(-2), { id, message, action }])
    setTimeout(() => setToasts(current => current.filter(one => one.id !== id)), action ? 6000 : 2600)
  }, [])

  // How the reader got to the page in view, for `onNavigate`.
  const move = useRef<MoveKind>('jump')

  const open = useCallback(
    (page: number, ayah?: AyahRef) => {
      move.current = 'jump'
      setPage(page)
      setActive(ayah ? { surah: ayah.surah, ayah: ayah.ayah } : undefined)
      setPicked(undefined)
    },
    [setPage],
  )

  // On a phone, going somewhere from the search or the index shows the place itself.
  const goTo = useCallback(
    (page: number, ayah?: AyahRef) => {
      open(page, ayah)
      if (isPhone) {
        setPanel(undefined)
        setBarsUp(false)
      }
    },
    [open, isPhone],
  )

  const openPlace = useOpenPlace(open, data.meta)
  const agents = useAgents(platform.agents, openPlace)
  const { setPausedUntil } = agents
  const pause = useCallback(
    (until: number | null) => {
      setPausedUntil(until)
      void platform.agents?.pause(until)
    },
    [setPausedUntil, platform.agents],
  )

  const surahName = useCallback(
    (surah: number) => {
      const one = data.meta.surahs[surah - 1]

      return settings.language === 'ar' ? (one?.nameArabic ?? '') : (one?.nameSimple ?? '')
    },
    [data.meta.surahs, settings.language],
  )

  const recitation = useRecitation(platform.library, settings.reciter, () => toast(t.recitationFailed))
  const { heard } = recitation
  const recite = useRecite(platform.recite, data, settings.reciteAlert)
  const canRecite = platform.recite !== undefined && data.searchText !== undefined
  // While reciting from memory, the page follows the reciter as it follows a recitation.
  const isReciting = recite.phase === 'listening' || recite.phase === 'finishing'
  const reciteWord = isReciting ? recite.at : undefined
  const recitingAt = useMemo(
    () => (reciteWord ? { surah: reciteWord.surah, ayah: reciteWord.ayah, word: reciteWord.position } : undefined),
    [reciteWord],
  )
  const followed = heard ?? recitingAt
  const markTitle = useCallback(
    (mark: WordMark) =>
      mark.mark === 'wrong' && mark.heard
        ? t.reciteHeardAs(mark.heard)
        : mark.mark === 'unclear' && mark.heard
          ? t.reciteUnclearWord(mark.heard)
          : mark.mark === 'missed'
            ? t.reciteMissedWord
            : mark.mark === 'hint'
              ? t.reciteHintWord
              : undefined,
    [t],
  )

  // Save a moment after the last change, not on every page turned.
  useEffect(() => {
    const timer = setTimeout(() => void platform.saveSettings(settings), 400)

    return () => clearTimeout(timer)
  }, [platform, settings])

  useEffect(() => {
    void loadFont(SURAH_NAMES_FAMILY, platform.extraFont(data.manifest, 'surahNames'), true).catch(() => {})
  }, [platform, data.manifest])

  useEffect(() => {
    if (openAt) {
      open(openAt.page, openAt.ayah)
    }
  }, [openAt, open])

  const isSpread =
    !isPhone &&
    (settings.spread === 'double' || (settings.spread === 'auto' && prefersSpread(view.width, view.height, lineEm)))
  const pages = isSpread ? spreadOf(settings.page) : [settings.page]
  const phone = isPhone ? fitPhone({ ...view, lineEm, zoom: settings.zoom }) : undefined
  const fontSize = phone?.fontSize ?? fitFontSize({ width: view.width - (view.width < NARROW_PX ? 0 : TURN_ROOM), height: view.height - 8, lineEm, pages: isSpread ? 2 : 1, zoom: settings.zoom })

  // Tell where the reader is: the last page in view, once per page.
  const lastInView = Math.max(...pages)
  const latest = useRef({ onNavigate, lastInView })
  latest.current = { onNavigate, lastInView }
  useEffect(() => {
    latest.current.onNavigate?.(latest.current.lastInView, move.current)
  }, [settings.page])

  // Opened where the reader stopped last time, that ayah is shown, once.
  const welcomed = useRef(false)
  useEffect(() => {
    if (welcomed.current) {
      return
    }
    welcomed.current = true
    const place = settings.lastAyah
    const page = place ? data.meta.ayahPages[place.surah - 1]?.[place.ayah - 1] : undefined
    const shownAtStart = settings.spread === 'single' ? [settings.page] : spreadOf(settings.page)
    if (isPhone && !place) {
      toast(t.barsHint)
    }
    if (openAt || !place || page === undefined || !shownAtStart.includes(page)) {
      return
    }
    setActive(place)
    toast(t.continueFrom(t.ayahOf(surahName(place.surah), n(place.ayah))))
  }, [settings, data.meta, openAt, toast, t, n, surahName, isPhone])

  // The page each word is on, for a recitation to turn the page as it reaches the next.
  const pageOfWord = useMemo(() => {
    const pages = new Map<string, number>()
    data.layout.pages.forEach((one, i) => {
      for (const line of one.lines) {
        if (line.t === 'ayah') {
          for (const [s, a, position] of line.w) {
            pages.set(`${s}:${a}:${position}`, i + 1)
          }
        }
      }
    })

    return pages
  }, [data.layout])

  // A page in view a while has been read: it counts toward the day's goal and the khatma.
  const inView = pages.join()
  const readState = useRef({ settings, toast, t, n })
  readState.current = { settings, toast, t, n }
  useEffect(() => {
    const timer = setTimeout(() => {
      if (document.visibilityState === 'hidden') {
        return
      }
      const { toast, t, n } = readState.current
      const day = localDay(new Date())
      let next = readState.current.settings
      for (const page of inView.split(',').map(Number)) {
        const counted = countPage(next, page, day, data.meta)
        next = counted.settings
        if (counted.done.goal) {
          toast(t.goalMet)
        }
        if (counted.done.khatma) {
          toast(t.khatmaDone)
        } else {
          counted.done.juz.forEach(juz => toast(t.juzDone(n(juz))))
        }
      }
      if (next !== readState.current.settings) {
        update(() => next)
      }
    }, READ_MS)

    return () => clearTimeout(timer)
  }, [inView, data.meta, update])

  // Fetch the fonts of the pages either side, so turning shows a drawn page at once.
  useEffect(() => {
    for (const near of [1, 2, -1, -2, 3, -3]) {
      const page = clampPage(settings.page + near)
      void loadFont(`${data.manifest.fonts.familyPrefix}${page}`, platform.pageFont(data.manifest, page)).catch(() => {})
    }
  }, [settings.page, data.manifest, platform])

  const go = (by: number) => {
    if (settings.pageSound && !recitation.isPlaying) {
      rustle()
    }
    move.current = 'turn'
    setActive(undefined)
    setPicked(undefined)
    update(current => ({ ...current, page: turn(current.page, by, isSpread) }))
  }

  const unpick = () => {
    setActive(undefined)
    setPicked(undefined)
  }
  const pick = (ayah: AyahRef, page: number, x: number, y: number) => {
    setActive(ayah)
    setPicked({ ayah, page, x, y })
    update(current => ({ ...current, lastAyah: ayah }))
    if (panel === 'tafsir') {
      setTafsirAyah(ayah)
    }
  }
  // On a phone a tap is for the bars, so an ayah's menu opens by holding it.
  const hold = useHold((target, x, y) => {
    const [surah, ayah] = target.closest<HTMLElement>('.mushaf-word')?.dataset['ayah']?.split(':').map(Number) ?? []
    const page = Number(target.closest<HTMLElement>('.mushaf-page')?.dataset['page'])
    if (surah && ayah && page) {
      setBarsUp(false)
      pick({ surah, ayah }, page, x, y)
    }
  })
  const menuAtPress = useRef(false)
  const tap = () => {
    if (hold.held.current) {
      return
    }
    // A tap off an open menu only closes it.
    if (menuAtPress.current) {
      unpick()
    } else if (barsUp) {
      setBarsUp(false)
      unpick()
    } else {
      setBarsUp(true)
    }
  }
  // Dragged rightward, the left page turns over to the right: the next page, as a Mushaf turns.
  const swipe = useSwipe(dx => {
    // A finger that has opened a menu is done, wherever it lifts.
    if (isPhone && hold.held.current) {
      return
    }
    setBarsUp(false)
    go(dx > 0 ? 1 : -1)
  })
  useWheelSwipe(viewRef, dx => go(dx > 0 ? 1 : -1))

  const here = { page: active ? (data.meta.ayahPages[active.surah - 1]?.[active.ayah - 1] ?? settings.page) : settings.page, ayah: active }
  const isBookmarked = findBookmark(settings, here.page, here.ayah) !== undefined
  const toggleHere = () => {
    update(current => toggleBookmark(current, here))
    toast(isBookmarked ? t.bookmarkRemoved : t.bookmarkAdded)
  }
  const cycleTheme = () =>
    update(current => ({ ...current, theme: THEMES[(THEMES.indexOf(current.theme) + 1) % THEMES.length] ?? 'day' }))
  const cycleLayout = () =>
    update(current => ({ ...current, spread: current.spread === 'auto' ? (isSpread ? 'single' : 'double') : current.spread === 'double' ? 'single' : 'double' }))
  const zoom = (by: number) =>
    update(current => ({ ...current, zoom: Math.min(3, Math.max(0.5, Math.round((current.zoom + by) * 10) / 10)) }))
  const togglePanel = (tab: PanelTab) => {
    setPanel(current => (current === tab ? undefined : tab))
    // It covers a phone's screen; closed, it leaves the page, not the bars.
    setBarsUp(false)
  }
  const showTafsir = (ayah: AyahRef) => {
    setTafsirAyah(ayah)
    setPicked(undefined)
    setPanel('tafsir')
  }
  const firstAyahHere = (): AyahRef => {
    const word = data.layout.pages[settings.page - 1]?.lines.flatMap(line => (line.t === 'ayah' ? line.w : [])).at(0)

    return { surah: word?.[0] ?? 1, ayah: word?.[1] ?? 1 }
  }
  const toggleRecitation = () => {
    if (!platform.library || isReciting) {
      return
    }
    if (!recitation.isOn) {
      void recitation.start(active ?? firstAyahHere())
    } else if (recitation.isPlaying) {
      recitation.pause()
    } else {
      recitation.resume()
    }
  }

  const startReciting = (ayah: AyahRef) => {
    if (!canRecite) {
      return
    }
    recitation.stop()
    // Its page, with nothing picked out: the hidden words show where to begin.
    open(data.meta.ayahPages[ayah.surah - 1]?.[ayah.ayah - 1] ?? settings.page)
    void recite.start(ayah)
  }
  const toggleReciting = () => {
    if (recite.phase === 'listening') {
      recite.stop()
    } else if (recite.phase === 'off' || recite.phase === 'done') {
      startReciting(active ?? firstAyahHere())
    }
  }

  // A recitation, or the reciter, turns the page when the word heard is on the next one.
  const following = useRef({ pages, isSpread, go, open, page: settings.page })
  following.current = { pages, isSpread, go, open, page: settings.page }
  useEffect(() => {
    if (!followed) {
      return
    }
    const page = pageOfWord.get(`${followed.surah}:${followed.ayah}:${followed.word ?? 1}`)
    const { pages: inView, isSpread: spread, go: turnPage, open: openPage, page: current } = following.current
    if (page === undefined || inView.includes(page)) {
      return
    }
    const ahead = turn(current, 1, spread)
    if ((spread ? spreadOf(ahead) : [ahead]).includes(page)) {
      turnPage(1)
    } else {
      openPage(page)
    }
  }, [followed, pageOfWord])
  useEffect(() => {
    if (heard) {
      update(current =>
        current.lastAyah?.surah === heard.surah && current.lastAyah.ayah === heard.ayah
          ? current
          : { ...current, lastAyah: { surah: heard.surah, ayah: heard.ayah } },
      )
    }
  }, [heard, update])
  const toggleFocus = () => {
    toast(settings.focusMode ? t.focusOff : t.focusOn)
    update(current => ({ ...current, focusMode: !current.focusMode }))
  }
  const calm = useIdle(CALM_MS, settings.focusMode && !isPhone) && !panel && !picked

  // A Mushaf turns leftward: ← is the next page, → the one before.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The page slider is an input too, but its arrows are the reader's: WebKit would
      // turn them around on a right-to-left slider.
      const typing =
        (event.target instanceof HTMLInputElement && event.target.type !== 'range') || event.target instanceof HTMLSelectElement
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && (key === 'k' || key === 'f' || key === 'g')) {
        event.preventDefault()
        setSearchFocus(count => count + 1)

        return
      }
      if (typing || event.ctrlKey || event.metaKey || event.altKey) {
        return
      }
      const actions: Record<string, () => void> = {
        ArrowLeft: () => go(1),
        PageDown: () => go(1),
        ' ': () => go(1),
        ArrowRight: () => go(-1),
        PageUp: () => go(-1),
        Home: () => open(1),
        End: () => open(604),
        '/': () => setSearchFocus(count => count + 1),
        '+': () => zoom(ZOOM_STEP),
        '=': () => zoom(ZOOM_STEP),
        '-': () => zoom(-ZOOM_STEP),
        '0': () => update(current => ({ ...current, zoom: 1 })),
        d: cycleTheme,
        f: toggleFocus,
        t: () => (panel === 'tafsir' ? setPanel(undefined) : platform.library && showTafsir(active ?? tafsirAyah ?? firstAyahHere())),
        p: toggleRecitation,
        r: toggleReciting,
        b: toggleHere,
        i: () => togglePanel('surahs'),
        m: () => togglePanel('bookmarks'),
        Escape: () => {
          unpick()
          setPanel(undefined)
        },
      }
      const action = actions[event.key]
      if (action) {
        event.preventDefault()
        action()
      }
    }
    window.addEventListener('keydown', onKey)

    return () => window.removeEventListener('keydown', onKey)
  })

  // Back closes what covers the page, the last opened first; over the page alone, it is the phone's.
  const isCovered = picked !== undefined || panel !== undefined || (isPhone && barsUp)
  const back = useRef(() => {})
  back.current = () => {
    if (picked) {
      unpick()
    } else if (panel) {
      setPanel(undefined)
    } else {
      setBarsUp(false)
    }
  }
  useEffect(() => (isCovered ? platform.onBack?.(() => back.current()) : undefined), [isCovered, platform])

  const firstWord = data.layout.pages[settings.page - 1]?.lines.flatMap(line => (line.t === 'ayah' ? line.w : [])).at(0)
  const surahOnPage = firstWord?.[0] ?? 1
  const juzOnPage = data.meta.pages[settings.page - 1]?.juz ?? 1

  const state: ReaderState = { data, platform, settings, update, t, n, surahName, open: goTo, toast }
  const ThemeIcon = { day: Sun, sepia: SunMoon, night: Moon, auto: Contrast }[settings.theme]
  const barsHidden = isPhone && (!barsUp || panel !== undefined)
  const hasDock = recitation.isOn || recite.isOn
  const paperTone = { '--warmth': settings.paper.warmth, '--dim': settings.paper.dim } as CSSProperties

  return (
    <ReaderContext.Provider value={state}>
      <div
        className={`reader${calm ? ' is-calm' : ''}${isPhone ? ' is-phone' : ''}${barsHidden ? ' is-bare' : ''}${hasDock ? ' has-dock' : ''}`}
        data-theme={theme}
        style={paperTone}
        dir={settings.language === 'ar' ? 'rtl' : 'ltr'}
        lang={settings.language}
      >
        <header className="top-bar">
          <div className="top-bar-start">
            <span className="brand" aria-label={t.appName}>
              <svg viewBox="0 0 40 40" aria-hidden="true">
                <path d="M20 2l5.3 7.2 8.9-1.4-1.4 8.9L40 20l-7.2 5.3 1.4 8.9-8.9-1.4L20 40l-5.3-7.2-8.9 1.4 1.4-8.9L0 20l7.2-5.3-1.4-8.9 8.9 1.4z" />
                <circle cx="20" cy="20" r="6" />
              </svg>
            </span>
            <button type="button" className="location" onClick={() => togglePanel('surahs')} title={t.index}>
              <span className="location-surah">{surahName(surahOnPage)}</span>
              <span className="location-sub">
                {t.juz} {n(juzOnPage)} · {t.page} {n(settings.page)}
              </span>
            </button>
            <WirdRing onClick={() => togglePanel('settings')} />
            <AgentChip sessions={agents.sessions} pausedUntil={agents.pausedUntil} onClick={() => togglePanel('settings')} />
          </div>
          <SearchBox focusKey={searchFocus} />
          <div className="top-bar-end">
            <button type="button" className={`icon-button${isBookmarked ? ' is-on' : ''}`} onClick={toggleHere} title={`${isBookmarked ? t.removeBookmark : t.addBookmark} (B)`} aria-pressed={isBookmarked}>
              <Bookmark size={19} fill={isBookmarked ? 'currentColor' : 'none'} />
            </button>
            <button type="button" className={`icon-button${panel === 'bookmarks' ? ' is-on' : ''}`} onClick={() => togglePanel('bookmarks')} title={`${t.bookmarks} (M)`}>
              <BookMarked size={19} />
              {settings.bookmarks.length > 0 ? <span className="badge">{n(settings.bookmarks.length)}</span> : null}
            </button>
            <button type="button" className={`icon-button is-index${panel === 'surahs' || panel === 'juz' ? ' is-on' : ''}`} onClick={() => togglePanel('surahs')} title={`${t.index} (I)`}>
              <BookOpen size={19} />
            </button>
            <span className="top-bar-divider" />
            <button type="button" className="icon-button is-layout" onClick={cycleLayout} title={isSpread ? t.layoutSingle : t.layoutDouble}>
              {isSpread ? <RectangleVertical size={19} /> : <Columns2 size={19} />}
            </button>
            <button type="button" className="icon-button is-theme" onClick={cycleTheme} title={`${t.theme}: ${t.themes[settings.theme]} (D)`}>
              <ThemeIcon size={19} />
            </button>
            <span className="zoom">
              <button type="button" className="icon-button" onClick={() => zoom(-ZOOM_STEP)} title={`${t.zoomOut} (−)`}>
                <Minus size={17} />
              </button>
              <button type="button" className="zoom-value" onClick={() => update(current => ({ ...current, zoom: 1 }))} title="0">
                {n(Math.round(settings.zoom * 100))}
                {settings.language === 'ar' ? '٪' : '%'}
              </button>
              <button type="button" className="icon-button" onClick={() => zoom(ZOOM_STEP)} title={`${t.zoomIn} (+)`}>
                <Plus size={17} />
              </button>
            </span>
            <button type="button" className={`icon-button${panel === 'settings' ? ' is-on' : ''}`} onClick={() => togglePanel('settings')} title={t.settings}>
              <Settings2 size={19} />
            </button>
          </div>
        </header>
        {banner}
        <AgentAlerts alerts={agents.alerts} onDismiss={agents.dismiss} />
        <div className="body">
          {panel ? (
            <SidePanel
              tafsirAyah={tafsirAyah}
              onTafsirAyah={ayah => {
                setTafsirAyah(ayah)
                open(data.meta.ayahPages[ayah.surah - 1]?.[ayah.ayah - 1] ?? settings.page, ayah)
              }}
              tab={panel}
              onTab={setPanel}
              onClose={() => setPanel(undefined)}
              page={here.page}
              active={active}
              currentSurah={surahOnPage}
              currentJuz={juzOnPage}
              pausedUntil={agents.pausedUntil}
              onPause={pause}
            />
          ) : null}
          <main
            className="view"
            ref={viewRef}
            // A finger sideways turns the page, unless the page is wider than the view and scrolls.
            style={{ touchAction: settings.zoom > 1 ? 'pan-x pan-y' : 'pan-y' }}
            onPointerDown={event => {
              swipe.onPointerDown(event)
              if (isPhone) {
                menuAtPress.current = picked !== undefined
                hold.onPointerDown(event)
              }
            }}
            onClickCapture={event => {
              // The click that ends a drag is not a click on what it ends over.
              if (swipe.dragged.current) {
                event.stopPropagation()
              } else if (isPhone) {
                event.stopPropagation()
                tap()
              }
            }}
            onClick={event => {
              // A click off the book lets go of the picked ayah.
              if (!(event.target as Element).closest('.book')) {
                unpick()
              }
            }}
          >
            <button type="button" className="turn turn-next" onClick={() => go(1)} aria-label={t.next} title={`${t.next} (←)`}>
              <ChevronLeft size={28} />
            </button>
            <button type="button" className="turn turn-previous" onClick={() => go(-1)} aria-label={t.previous} title={`${t.previous} (→)`}>
              <ChevronRight size={28} />
            </button>
            {view.width > 0 ? (
              // Facing pages read right to left, whatever the interface language.
              <div className="spread" style={{ fontSize: `${fontSize}px` }}>
                <Book
                  pages={pages}
                  renderPage={page => (
                    <MushafPage
                      key={page}
                      data={data}
                      platform={platform}
                      page={page}
                      fontSize={fontSize}
                      {...(phone ? { box: phone.box } : {})}
                      active={active}
                      bookmarks={bookmarksOn(settings, [page])}
                      heard={heard}
                      markOf={recite.isOn ? recite.markOf : undefined}
                      markTitle={markTitle}
                      onPickAyah={(ayah, x, y) => {
                        // A second click on the picked ayah lets it go.
                        if (active?.surah === ayah.surah && active.ayah === ayah.ayah) {
                          unpick()

                          return
                        }
                        pick(ayah, page, x, y)
                      }}
                      loadingText={t.loading}
                    />
                  )}
                />
              </div>
            ) : null}
          </main>
        </div>
        <PageSlider page={settings.page} onPage={page => open(page)} />
        <RecitationBar recitation={recitation} />
        <ReciteBar recite={recite} />
        {picked ? (
          <AyahMenu
            picked={picked}
            onClose={() => setPicked(undefined)}
            onCopied={unpick}
            onTafsir={
              platform.library
                ? () => {
                    showTafsir(picked.ayah)
                    setPicked(undefined)
                  }
                : undefined
            }
            onListen={
              platform.library && !isReciting
                ? () => {
                    void recitation.start(picked.ayah)
                    setPicked(undefined)
                  }
                : undefined
            }
            onRecite={
              canRecite && !isReciting
                ? () => {
                    startReciting(picked.ayah)
                    setPicked(undefined)
                  }
                : undefined
            }
          />
        ) : null}
        <Toasts toasts={toasts} onDone={id => setToasts(current => current.filter(one => one.id !== id))} />
      </div>
    </ReaderContext.Provider>
  )
}

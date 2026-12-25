import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import {
  bookmarksOn,
  clampPage,
  countPage,
  findBookmark,
  localDay,
  migrateSettings,
  pageOfAyah,
  reciterOf,
  spreadOf,
  stepAyah,
  stepZoom,
  THEMES,
  toggleBookmark,
  turn,
  type AyahRange,
  type AyahRef,
  type Settings,
  type Theme,
  type ThemeChoice,
} from '@mushaf/core'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'

import { AgentAlerts, AgentChip, SettingsTab, useAgents, useOpenPlace } from './Agents.tsx'
import { Book } from './Book.tsx'
import { AyahMenu, PageSlider, Toasts, WirdRing, type Picked, type ToastMessage } from './Chrome.tsx'
import { ReaderContext, digitsFor, type ReaderState } from './context.tsx'
import { DisplayPanel } from './DisplayPanel.tsx'
import { loadFont } from './fonts.ts'
import { fitFontSize, fitPhone, prefersSpread } from './geometry.ts'
import { useHold, useIdle, usePinch, useSize, useSwipe, useWheelSwipe } from './gestures.ts'
import { stringsFor } from './i18n.ts'
import { useMedia, usePhone, useSideways } from './media.ts'
import { MushafPage, SURAH_NAMES_FAMILY } from './MushafPage.tsx'
import type { MoveKind, Platform, ReaderData } from './platform.ts'
import { ListenPanel, RecitationDock, useRecitation } from './Recitation.tsx'
import { ReciteDock, useRecite, type WordMark } from './Recite.tsx'
import { useKeptRecitals } from './KeptRecitals.tsx'
import { RecitePanel, ReciteTabs, type ReciteTab } from './RecitePanel.tsx'
import { ReviewStrip } from './ReciteReview.tsx'
import { ReciterPicker } from './ReciterPicker.tsx'
import { bringIntoSight, placeAt, putBack, roomLeft, scrollersIn, type Place } from './scrolling.ts'
import { SearchBox } from './SearchBox.tsx'
import { SidePanel, type PanelTab } from './SidePanel.tsx'
import { rustle } from './sound.ts'
import { TafsirPanel } from './Tafsir.tsx'
import { BottomBar, TopBar, type Tools } from './Toolbar.tsx'

const THEME_CYCLE: ThemeChoice[] = [...THEMES, 'auto']
/** A page counts as read once it has been in view this long. */
const READ_MS = 20_000
/** In focus mode, the bars fade once the mouse and keys have rested this long. */
const CALM_MS = 3000
const SYSTEM_DARK = '(prefers-color-scheme: dark)'
/** Narrower than this, the page takes the whole width: no room for the turn buttons beside it. */
const NARROW_PX = 560
/** Room either side of the page for the turn buttons, in px. */
const TURN_ROOM = 96
/** The share of the view the space bar scrolls a tall page by, keeping a line or two in sight. */
const SCROLL_BY = 0.85
/** Scrolled by hand, the page is left alone this long before it follows a recitation again. */
const HANDS_OFF_MS = 6000
/** How long the bars take to come over the page, or go. */
const BARS_MS = 300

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
  // Whether the reciters were opened from the listening options, to go back to.
  const [isFromOptions, setIsFromOptions] = useState(false)
  const openReciters = (fromOptions = false) => {
    setIsFromOptions(fromOptions)
    setPanel('reciters')
  }
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const [searchFocus, setSearchFocus] = useState(0)
  const [isSearching, setIsSearching] = useState(false)
  const [hasTip, setHasTip] = useState(false)
  const [tafsirAyah, setTafsirAyah] = useState<AyahRef>()
  const [viewRef, view] = useSize<HTMLDivElement>()
  // On a phone the page has the screen to itself; a tap brings the bars, and another sends them away.
  const isPhone = usePhone()
  const [barsUp, setBarsUp] = useState(false)
  const isSideways = useSideways()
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

  // The ayah to bring into sight once its page is drawn.
  const [target, setTarget] = useState<AyahRef>()

  // Text longer than its page opens at its first line, or its last on the way back.
  const landing = useRef<'top' | 'bottom'>('top')
  // How the reader got to the page in view, for `onNavigate`.
  const move = useRef<MoveKind>('jump')

  const open = useCallback(
    (page: number, ayah?: AyahRef) => {
      move.current = 'jump'
      landing.current = 'top'
      setPage(page)
      setActive(ayah ? { surah: ayah.surah, ayah: ayah.ayah } : undefined)
      setTarget(ayah && { surah: ayah.surah, ayah: ayah.ayah })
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
        setIsSearching(false)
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

  const recitation = useRecitation(platform.library, data, {
    reciter: settings.reciter,
    speed: settings.speed,
    onProblem: (problem, at) => {
      if (problem === 'failed') {
        toast(t.recitationFailed)

        return
      }
      const reciter = reciterOf(settings.reciter)
      const name = settings.language === 'ar' ? reciter.nameArabic : reciter.nameLatin
      toast(problem === 'lacks-ayah' ? t.reciterLacksAyah(name) : t.reciterLacks(name, surahName(at.surah)), { label: t.chooseReciter, run: () => openReciters() })
    },
  })
  const { heard } = recitation
  const recite = useRecite(platform.recite, data, { isAlerting: settings.reciteAlert, showFirstWords: settings.reciteFirstWords, isKept: settings.reciteKeep })
  // Hidden and shown word by word anywhere; heard only in the app.
  const canPractise = data.searchText !== undefined
  const canHear = platform.recite !== undefined && canPractise
  // While reciting from memory, the page follows the reciter as it follows a recitation.
  const isReciting = recite.isBusy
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
            : mark.mark === 'held'
              ? t.reciteHeldWord
              : mark.isHelped
                ? t.reciteHintedWord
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

  const fit = settings.fit === 'auto' ? (isPhone && isSideways ? 'width' : 'page') : settings.fit
  const room = { width: view.width - (view.width < NARROW_PX ? 0 : TURN_ROOM), height: view.height - 8, lineEm, fit }
  const isSpread =
    !isPhone &&
    (settings.spread === 'double' ||
      (settings.spread === 'auto' && fit === 'page' && prefersSpread(view.width, view.height, lineEm)))
  const pages = isSpread ? spreadOf(settings.page) : [settings.page]
  const phone = isPhone ? fitPhone({ ...view, lineEm, fit }) : undefined
  const fontSize = phone?.fontSize ?? fitFontSize({ ...room, pages: isSpread ? 2 : 1 })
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
    if (welcomed.current || view.width === 0) {
      return
    }
    welcomed.current = true
    const place = settings.lastAyah
    const page = place ? data.meta.ayahPages[place.surah - 1]?.[place.ayah - 1] : undefined
    setHasTip(isPhone && !place)
    if (openAt || !place || page === undefined || !pages.includes(page)) {
      return
    }
    setActive(place)
    setTarget(place)
    toast(t.continueFrom(t.ayahOf(surahName(place.surah), n(place.ayah))))
  }, [settings, data.meta, openAt, toast, t, n, surahName, isPhone, pages, view.width])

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
    landing.current = by > 0 ? 'top' : 'bottom'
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
  /** An ayah being recited has no menu: it is not to be copied, or read in its tafsir. */
  const isRecited = (ayah: AyahRef) => {
    const { range, isBusy } = recite

    return isBusy && range !== undefined && ayah.surah === range.surah && ayah.ayah >= range.from && ayah.ayah <= range.to
  }
  const pick = (ayah: AyahRef, page: number, x: number, y: number) => {
    if (isRecited(ayah)) {
      return
    }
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
    setHasTip(false)
    // Off a panel that leaves the page in sight, a tap closes it.
    if (panel || isSearching) {
      setPanel(undefined)
      setIsSearching(false)
      setBarsUp(false)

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

  // As the text changes size, or the phone is turned, the word in the middle of what is in
  // sight, or between the fingers, stays where it is; text at its first line stays there.
  const place = useRef<Place>(undefined)
  const pinched = useRef<Place>(undefined)
  const noting = useRef<ReturnType<typeof setTimeout>>(undefined)
  const notePlace = () => {
    clearTimeout(noting.current)
    noting.current = setTimeout(() => {
      place.current = viewRef.current ? placeAt(viewRef.current) : undefined
    }, 120)
  }
  useEffect(() => () => clearTimeout(noting.current), [])
  usePinch(viewRef, settings.zoom, {
    onStart: point => {
      pinched.current = viewRef.current ? placeAt(viewRef.current, point) : undefined
    },
    onZoom: zoom => update(current => (current.zoom === zoom ? current : { ...current, zoom })),
    onEnd: () => {
      pinched.current = undefined
      notePlace()
    },
  })
  useLayoutEffect(() => {
    const at = pinched.current ?? place.current
    if (viewRef.current && at) {
      putBack(viewRef.current, at)
    }
  }, [fontSize, settings.zoom, viewRef])
  useLayoutEffect(() => {
    const element = viewRef.current
    place.current = undefined
    if (element) {
      element.scrollTop = landing.current === 'bottom' ? element.scrollHeight : 0
    }
  }, [settings.page, viewRef])
  /** Text longer than its page, or the screen, scrolls to its end before the page turns. */
  const goOn = (by: 1 | -1) => {
    const all = viewRef.current ? scrollersIn(viewRef.current) : []
    const next = (by === 1 ? all : all.reverse()).find(one => roomLeft(one, by) > 2)
    if (next) {
      next.scrollBy({ top: by * next.clientHeight * SCROLL_BY, behavior: 'smooth' })
    } else {
      go(by)
    }
  }

  const here = { page: active ? (data.meta.ayahPages[active.surah - 1]?.[active.ayah - 1] ?? settings.page) : settings.page, ayah: active }
  const isBookmarked = findBookmark(settings, here.page, here.ayah) !== undefined
  const toggleHere = () => {
    update(current => toggleBookmark(current, here))
    toast(isBookmarked ? t.bookmarkRemoved : t.bookmarkAdded)
  }
  const cycleTheme = () =>
    update(current => ({ ...current, theme: THEME_CYCLE[(THEME_CYCLE.indexOf(current.theme) + 1) % THEME_CYCLE.length] ?? 'day' }))
  const zoom = (by: 1 | -1) => update(current => ({ ...current, zoom: stepZoom(current.zoom, by) }))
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
  /** By the keys: the ayah after the one picked, or before it, wherever its page is. */
  const pickNext = (by: 1 | -1) => {
    const next = active ? stepAyah(data.meta, active, by) : firstAyahHere()
    if (next) {
      const page = pageOfAyah(data.meta, next) ?? settings.page
      if (pages.includes(page)) {
        setActive(next)
        setTarget(next)
        setPicked(undefined)
      } else {
        open(page, next)
      }
      update(current => ({ ...current, lastAyah: next }))
    }
  }
  const openMenu = () => {
    const word = active && viewRef.current?.querySelector(`.book-slot [data-ayah="${active.surah}:${active.ayah}"]`)
    if (active && word && !isRecited(active)) {
      const box = word.getBoundingClientRect()
      setPicked({ ayah: active, page: pageOfAyah(data.meta, active) ?? settings.page, x: box.left + box.width / 2, y: box.bottom, isByKey: true })
    }
  }
  const toggleRecitation = () => {
    if (!platform.library || recite.isBusy) {
      return
    }
    if (!recitation.isOn) {
      recitation.start(active ?? firstAyahHere())
    } else if (recitation.isPlaying) {
      recitation.pause()
    } else {
      recitation.resume()
    }
  }

  // The ayah a recital is to begin from, as asked for in the ayah's menu.
  const [reciteFrom, setReciteFrom] = useState<AyahRef>()
  // Which of its panel's tabs is open; a review opened from those kept goes back to them.
  const [reciteTab, setReciteTab] = useState<ReciteTab>('new')
  const kept = useKeptRecitals(platform.recite?.kept, panel === 'recite' && recite.phase === 'off')
  const isReviewing = recite.review !== undefined && recite.phase === 'done'
  const isOpenedFromKept = panel === 'recite' && isReviewing && reciteTab === 'kept'
  const setUpReciting = (from?: AyahRef) => {
    if (recite.isBusy) {
      return
    }
    recite.close()
    setReciteTab('new')
    setReciteFrom(from)
    setPicked(undefined)
    setPanel('recite')
    setBarsUp(false)
  }
  const [reviewed, setReviewed] = useState<AyahRef>()
  const isRoomy = useMedia('(min-width: 1200px)')
  const isRecitingNow = useRef(recite.isBusy)
  isRecitingNow.current = recite.isBusy
  const showKept = () => {
    // Asked for from a message still there as another recital goes on: that one is not given up for it.
    if (isRecitingNow.current) {
      return
    }
    recitation.stop()
    recite.close()
    setReciteTab('kept')
    setPanel('recite')
  }
  const endReview = () => {
    // One just over goes among those kept: it is said where to find it.
    if (recite.isSaved && reciteTab === 'new') {
      toast(t.keptAt, { label: t.showKept, run: showKept })
    }
    recitation.stop()
    recite.close()
    setPanel(undefined)
  }
  const pageOf = (ayah: AyahRef) => pageOfAyah(data.meta, ayah) ?? settings.page
  const startReciting = (range: AyahRange, isQuiet = false) => {
    recitation.stop()
    // Its page, with nothing picked out: the hidden words show where to begin.
    open(pageOf({ surah: range.surah, ayah: range.from }))
    setPanel(undefined)
    setReviewed(undefined)
    setReciteTab('new')
    setToasts([])
    recite.start(range, isQuiet)
  }
  const toggleReciting = () => {
    if (recite.phase === 'starting') {
      recite.cancel()
    } else if (recite.isBusy) {
      recite.stop()
    } else if (panel === 'recite') {
      setPanel(undefined)
    } else if (recite.review) {
      setPanel('recite')
    } else {
      setUpReciting()
    }
  }
  // Over, or never begun: how it went, or what went wrong, is in its panel.
  const { phase: recitePhase, error: reciteError } = recite
  useEffect(() => {
    if (recitePhase === 'done' || (recitePhase === 'off' && reciteError)) {
      setPanel('recite')
    } else if (recitePhase === 'starting') {
      setPanel(undefined)
    }
  }, [recitePhase, reciteError])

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
  const showWord = useCallback(
    ({ surah, ayah }: AyahRef, position: number) => viewRef.current !== null && bringIntoSight(viewRef.current, `${surah}:${ayah}`, position),
    [viewRef],
  )
  // The line recited is kept in sight, unless the reader has just scrolled it themself.
  const scrolledAt = useRef(0)
  const touched = () => {
    scrolledAt.current = Date.now()
  }
  useEffect(() => {
    if (followed && Date.now() - scrolledAt.current >= HANDS_OFF_MS) {
      showWord(followed, followed.word ?? 1)
    }
  }, [followed, showWord, settings.page])
  // So it is when the phone is turned, or the bars come over the page, once they are in place.
  const lastFollowed = useRef(followed)
  lastFollowed.current = followed
  const barsHidden = isPhone && ((!barsUp && !isSearching) || panel !== undefined)
  useEffect(() => {
    const timer = setTimeout(() => {
      if (lastFollowed.current) {
        showWord(lastFollowed.current, lastFollowed.current.word ?? 1)
      }
    }, BARS_MS)

    return () => clearTimeout(timer)
  }, [fontSize, settings.zoom, barsHidden, showWord])
  // An ayah gone to is brought into sight too: its page's font may still be loading.
  useEffect(() => {
    if (!target) {
      return
    }
    let tries = 0
    const timer = setInterval(() => {
      if (showWord(target, 1) || ++tries > 50) {
        clearInterval(timer)
      }
    }, 60)

    return () => clearInterval(timer)
  }, [target, showWord])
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

  const openSearch = () => {
    // On a phone it has the bar to itself, which a panel or menu would hide; elsewhere it is always there.
    if (isPhone) {
      setIsSearching(true)
      setPanel(undefined)
      unpick()
    }
    setSearchFocus(count => count + 1)
  }

  // A Mushaf turns leftward: ← is the next page, → the one before.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The page slider is an input too, but its arrows are the reader's: WebKit would
      // turn them around on a right-to-left slider.
      const typing =
        (event.target instanceof HTMLInputElement && (event.target.type !== 'range' || event.target.closest('.side-panel') !== null)) || event.target instanceof HTMLSelectElement
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && (key === 'k' || key === 'f' || key === 'g')) {
        event.preventDefault()
        openSearch()

        return
      }
      // A button in reach of the space bar is pressed by it.
      const pressing = (event.key === ' ' || event.key === 'Enter') && event.target instanceof HTMLButtonElement
      if (typing || pressing || event.ctrlKey || event.metaKey || event.altKey) {
        return
      }
      const actions: Record<string, () => void> = {
        ArrowLeft: () => go(1),
        PageDown: () => goOn(1),
        ' ': () => goOn(event.shiftKey ? -1 : 1),
        ArrowRight: () => go(-1),
        PageUp: () => goOn(-1),
        ArrowDown: () => pickNext(1),
        ArrowUp: () => pickNext(-1),
        Enter: () => openMenu(),
        Home: () => open(1),
        End: () => open(604),
        '/': openSearch,
        '+': () => zoom(1),
        '=': () => zoom(1),
        '-': () => zoom(-1),
        '0': () => update(current => ({ ...current, zoom: 1 })),
        d: cycleTheme,
        f: toggleFocus,
        t: () => (panel === 'tafsir' ? setPanel(undefined) : platform.library && showTafsir(active ?? tafsirAyah ?? firstAyahHere())),
        p: toggleRecitation,
        r: toggleReciting,
        h: recite.showNext,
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
  const isCovered = picked !== undefined || panel !== undefined || (isPhone && (barsUp || isSearching))
  const back = useRef(() => {})
  back.current = () => {
    if (picked) {
      unpick()
    } else if (panel === 'reciters' && isFromOptions) {
      setPanel('listen')
    } else if (isOpenedFromKept) {
      showKept()
    } else if (panel) {
      setPanel(undefined)
    } else if (isSearching) {
      setIsSearching(false)
    } else {
      setBarsUp(false)
    }
  }
  useEffect(() => (isCovered ? platform.onBack?.(() => back.current()) : undefined), [isCovered, platform])

  const firstWord = data.layout.pages[settings.page - 1]?.lines.flatMap(line => (line.t === 'ayah' ? line.w : [])).at(0)
  const surahOnPage = firstWord?.[0] ?? 1
  const juzOnPage = data.meta.pages[settings.page - 1]?.juz ?? 1

  const state: ReaderState = { data, platform, settings, update, t, n, surahName, open: goTo, toast }
  const isIndexOn = panel === 'surahs' || panel === 'juz' || panel === 'bookmarks'
  const dock = recite.isBusy ? (
    <ReciteDock recite={recite} />
  ) : recitation.isOn ? (
    <RecitationDock recitation={recitation} onReciters={() => openReciters()} onOptions={() => togglePanel('listen')} isOptionsOpen={panel === 'listen'} />
  ) : recite.review && panel !== 'recite' ? (
    <ReviewStrip review={recite.review} onOpen={() => setPanel('recite')} onDone={endReview} />
  ) : null
  const tools: Tools = {
    onTafsir: platform.library ? () => (panel === 'tafsir' ? setPanel(undefined) : showTafsir(active ?? firstAyahHere())) : undefined,
    onListen: platform.library ? toggleRecitation : undefined,
    onRecite: toggleReciting,
    onDisplay: () => togglePanel('display'),
    isTafsirOn: panel === 'tafsir',
    isListenOn: recitation.isOn,
    isReciteOn: recite.isBusy || panel === 'recite',
    isDisplayOn: panel === 'display',
  }
  const search = (
    <SearchBox
      focusKey={searchFocus}
      onClose={() => setIsSearching(false)}
    />
  )

  return (
    <ReaderContext.Provider value={state}>
      <div
        className={`reader${calm ? ' is-calm' : ''}${isPhone ? ` is-phone ${isSideways ? 'is-sideways' : 'is-upright'}` : ''}${barsHidden ? ' is-bare' : ''}${dock ? ' has-dock' : ''}${recite.isBusy ? ' is-reciting' : ''}`}
        data-theme={theme}
        data-weight={settings.weight}
        dir={settings.language === 'ar' ? 'rtl' : 'ltr'}
        lang={settings.language}
      >
        <TopBar
          isPhone={isPhone}
          surah={surahOnPage}
          juz={juzOnPage}
          page={settings.page}
          isIndexOn={isIndexOn}
          onIndex={() => (isIndexOn ? setPanel(undefined) : togglePanel('surahs'))}
          isBookmarked={isBookmarked}
          onBookmark={toggleHere}
          isSettingsOn={panel === 'settings'}
          onSettings={() => togglePanel('settings')}
          isSearching={isSearching}
          onSearch={on => (on ? openSearch() : setIsSearching(false))}
          search={search}
          tools={tools}
        >
          <WirdRing onClick={() => togglePanel('settings')} />
          <AgentChip sessions={agents.sessions} pausedUntil={agents.pausedUntil} onClick={() => togglePanel('settings')} />
        </TopBar>
        {banner}
        <AgentAlerts alerts={agents.alerts} onDismiss={agents.dismiss} />
        <div className="body">
          {panel ? (
            <SidePanel
              tab={panel}
              onTab={setPanel}
              onClose={() => setPanel(undefined)}
              onBack={panel === 'reciters' && isFromOptions ? () => setPanel('listen') : isOpenedFromKept ? showKept : undefined}
              head={
                panel !== 'recite' ? undefined : isReviewing ? (
                  t.reciteReview
                ) : canPractise && platform.recite?.kept ? (
                  <ReciteTabs tab={reciteTab} onTab={setReciteTab} count={kept.recitals?.length ?? 0} />
                ) : undefined
              }
              page={here.page}
              active={active}
              currentSurah={surahOnPage}
              currentJuz={juzOnPage}
              aboveIndex={isPhone ? <PageSlider page={settings.page} onPage={page => goTo(page)} /> : undefined}
            >
              {panel === 'tafsir' ? (
                <TafsirPanel
                  ayah={tafsirAyah ?? active}
                  onAyah={ayah => {
                    setTafsirAyah(ayah)
                    open(pageOf(ayah), ayah)
                  }}
                />
              ) : panel === 'recite' ? (
                <RecitePanel
                  canPractise={canPractise}
                  canHear={canHear}
                  recite={recite}
                  from={reciteFrom ?? active ?? firstAyahHere()}
                  onStart={startReciting}
                  tab={reciteTab}
                  kept={kept}
                  onOpenKept={review => {
                    recitation.stop()
                    open(pageOf({ surah: review.range.surah, ayah: review.range.from }))
                    setReviewed(undefined)
                    recite.reopen(review)
                  }}
                  onShow={ayah => {
                    setReviewed(ayah)
                    open(pageOf(ayah), ayah)
                    // Over the page, the panel makes way for it.
                    if (!isRoomy) {
                      setPanel(undefined)
                    }
                  }}
                  onRetry={ayah => {
                    recitation.stop()
                    setReviewed(ayah)
                    open(pageOf(ayah))
                    recite.retry(ayah)
                  }}
                  lastShown={reviewed}
                  onQuiet={recitation.stop}
                  onListen={platform.library ? recitation.startAlone : undefined}
                  listeningTo={recitation.isOn ? heard : undefined}
                  onDone={endReview}
                />
              ) : panel === 'listen' ? (
                <ListenPanel recitation={recitation} at={active ?? firstAyahHere()} onReciters={() => openReciters(true)} />
              ) : panel === 'reciters' ? (
                <ReciterPicker surah={heard?.surah ?? surahOnPage} />
              ) : panel === 'display' ? (
                <DisplayPanel />
              ) : panel === 'settings' ? (
                <SettingsTab pausedUntil={agents.pausedUntil} onPause={pause} />
              ) : null}
            </SidePanel>
          ) : null}
          <main
            className="view"
            ref={viewRef}
            // A finger sideways turns the page.
            style={{ touchAction: 'pan-y' }}
            onScrollCapture={notePlace}
            onWheel={touched}
            onTouchMove={touched}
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
              } else if ((event.target as Element).closest('.is-recite-next, .is-recite-held')) {
                // The next word, touched where it is hidden, shows.
                event.stopPropagation()
                recite.showNext()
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
                      scale={settings.zoom}
                      isTall={fit === 'width'}
                      opensAtEnd={landing.current === 'bottom'}
                      active={active}
                      bookmarks={bookmarksOn(settings, [page])}
                      heard={heard}
                      markOf={recite.phase === 'off' ? undefined : recite.markOf}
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
        {/* The tools stay in reach while something plays; reciting has the screen to itself. */}
        {isPhone && !recite.isBusy ? <BottomBar tools={tools} /> : null}
        {isPhone ? dock : dock ?? <PageSlider page={settings.page} onPage={page => open(page)} />}
        {hasTip ? (
          <div className="tip" role="note">
            <span>{t.barsHint}</span>
            <button type="button" className="icon-button is-small" onClick={() => setHasTip(false)} aria-label={t.dismissTip}>
              <X size={16} />
            </button>
          </div>
        ) : null}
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
              platform.library && !recite.isBusy
                ? () => {
                    recitation.start(picked.ayah)
                    setPicked(undefined)
                  }
                : undefined
            }
            onRecite={canPractise && !recite.isBusy ? () => setUpReciting(picked.ayah) : undefined}
          />
        ) : null}
        <Toasts toasts={toasts} onDone={id => setToasts(current => current.filter(one => one.id !== id))} />
      </div>
    </ReaderContext.Provider>
  )
}

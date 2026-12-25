import { DEFAULT_RECITER, reciterId, TAFSIR_IDS, type TafsirId } from './library.ts'
import { clampPage, isPage } from './navigation.ts'
import type { AyahRef } from './types.ts'

/** The moods the page is drawn in, lightest to darkest: white, paper, soft green, night and black. */
export const THEMES = ['day', 'sepia', 'green', 'blue', 'rose', 'night', 'forest', 'black'] as const
export type Theme = (typeof THEMES)[number]
/** `auto` follows the system's light or dark. */
export type ThemeChoice = Theme | 'auto'
/**
 * How a page fills its view: the whole page in sight, or as wide as the view, scrolled
 * down. `auto` shows the whole page, but fills the width of a phone on its side.
 */
export type Fit = 'auto' | 'page' | 'width'
export type Spread = 'auto' | 'single' | 'double'
export type Language = 'ar' | 'en'

export const BOOKMARK_COLORS = ['gold', 'green', 'blue', 'rose', 'violet'] as const
export type BookmarkColor = (typeof BOOKMARK_COLORS)[number]

export interface Bookmark {
  id: string
  page: number
  surah?: number
  ayah?: number
  label?: string
  color: BookmarkColor
  /** ms since the epoch. */
  createdAt: number
}

export interface AgentSettings {
  enabled: boolean
  /** Opens the Mushaf when the agent has worked this long on one task. 0 never opens it. */
  openAfterMinutes: number
}

/** What the reader has read: today's pages toward a daily goal, and the khatma so far. */
export interface Reading {
  /** Pages a day; 0 sets no goal. */
  goal: number
  /** The local day ("2026-10-20") `today` belongs to. */
  day: string
  /** Pages read that day. */
  today: number[]
  /** Days in a row the goal was met, the last of them `streakDay`. */
  streak: number
  streakDay: string
  /** Pages read in the khatma under way, in order. */
  khatma: number[]
  /** Khatmas completed. */
  khatmas: number
}

export interface Settings {
  v: 1
  page: number
  bookmarks: Bookmark[]
  theme: ThemeChoice
  /** The bars fade once the mouse rests. */
  focusMode: boolean
  reading: Reading
  /** The ayah the reader was last at, picked or heard, to come back to. */
  lastAyah: AyahRef | null
  /** The tafsir shown; null follows the interface language. */
  tafsir: TafsirId | null
  /** The recitation listened to, by its id in `RECITERS`. */
  reciter: string
  /** The recitations starred, the last first. */
  favoriteReciters: string[]
  /** How fast a recitation plays: one of `SPEEDS`. */
  speed: number
  /** A soft rustle as a page turns. */
  pageSound: boolean
  /** While reciting from memory, a quiet sound at a mistake: a word wrong, left out, or another ayah said. */
  reciteAlert: boolean
  /** Keep the sound of a recital on the device, to listen to again. */
  reciteKeep: boolean
  /** While reciting from memory, each ayah's first word shows, to begin it by. */
  reciteFirstWords: boolean
  fit: Fit
  /** How large the text is, times the print's: one of `ZOOMS`, or between two when pinched. */
  zoom: number
  /** How heavy the text is drawn. */
  weight: Weight
  spread: Spread
  language: Language
  /** The Mushaf pack the pages are drawn with. */
  pack: string
  /** By agent id ("claude", "codex", …); a missing agent uses `agentDefaults`. */
  agents: Record<string, AgentSettings>
  agentDefaults: AgentSettings
  alerts: {
    /** How the Mushaf opens for an agent at work: in front, behind the window in use, or only a notification. */
    openStyle: OpenStyle
    /** Open only once the user has left the keyboard and mouse for a while, not while they work in another agent. */
    onlyWhenIdle: boolean
    /** A system notification as well as the banner, when the Mushaf isn't in front. */
    notify: boolean
    /** Notify when an agent finishes even though the Mushaf is closed. */
    notifyWhenClosed: boolean
    /** A soft chime with each alert. */
    sound: boolean
  }
}

export type OpenStyle = 'front' | 'behind' | 'notify'

/** The steps of the text's size, and its bounds: at 1 the page is the print, line for line. */
export const ZOOMS = [1, 1.15, 1.3, 1.5, 1.75, 2, 2.5, 3] as const
export const WEIGHTS = ['light', 'regular', 'medium', 'bold'] as const
export type Weight = (typeof WEIGHTS)[number]
export const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5] as const

/** The next size up or down from any size. */
export function stepZoom(zoom: number, by: 1 | -1): number {
  const next = by === 1 ? ZOOMS.find(step => step > zoom + 0.001) : ZOOMS.findLast(step => step < zoom - 0.001)

  return next ?? clampZoom(zoom)
}

export const clampZoom = (zoom: number) => Math.min(ZOOMS.at(-1) ?? 3, Math.max(ZOOMS[0], zoom))

export const DEFAULT_SETTINGS: Settings = {
  v: 1,
  page: 1,
  bookmarks: [],
  theme: 'day',
  focusMode: false,
  reading: { goal: 0, day: '', today: [], streak: 0, streakDay: '', khatma: [], khatmas: 0 },
  lastAyah: null,
  tafsir: null,
  reciter: DEFAULT_RECITER,
  favoriteReciters: [],
  speed: 1,
  pageSound: false,
  reciteAlert: true,
  reciteKeep: true,
  reciteFirstWords: false,
  fit: 'auto',
  zoom: 1,
  weight: 'regular',
  spread: 'auto',
  language: 'ar',
  pack: 'qcf-v2',
  agents: {},
  agentDefaults: { enabled: true, openAfterMinutes: 2 },
  alerts: { openStyle: 'front', onlyWhenIdle: true, notify: false, notifyWhenClosed: false, sound: false },
}

export const agentSettings = (settings: Settings, agent: string): AgentSettings =>
  settings.agents[agent] ?? settings.agentDefaults

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const pick = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback

const number = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback

const boolean = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback)

function agent(value: unknown, fallback: AgentSettings): AgentSettings {
  const raw = isRecord(value) ? value : {}

  return {
    enabled: boolean(raw['enabled'], fallback.enabled),
    openAfterMinutes: number(raw['openAfterMinutes'], fallback.openAfterMinutes, 0, 24 * 60),
  }
}

const day = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '')

/** Pages, each once, in order. */
const pageList = (value: unknown) =>
  Array.isArray(value) ? [...new Set(value.filter((page): page is number => typeof page === 'number' && isPage(page)))].sort((a, b) => a - b) : []

function reading(value: unknown): Reading {
  const raw = isRecord(value) ? value : {}

  return {
    goal: Math.round(number(raw['goal'], 0, 0, 60)),
    day: day(raw['day']),
    today: pageList(raw['today']),
    streak: Math.round(number(raw['streak'], 0, 0, Number.MAX_SAFE_INTEGER)),
    streakDay: day(raw['streakDay']),
    khatma: pageList(raw['khatma']),
    khatmas: Math.round(number(raw['khatmas'], 0, 0, Number.MAX_SAFE_INTEGER)),
  }
}

function ayahRef(value: unknown): AyahRef | null {
  if (!isRecord(value) || typeof value['surah'] !== 'number' || typeof value['ayah'] !== 'number') {
    return null
  }
  const { surah, ayah } = value

  return Number.isInteger(surah) && Number.isInteger(ayah) && surah >= 1 && surah <= 114 && ayah >= 1 && ayah <= 286 ? { surah, ayah } : null
}

function bookmark(value: unknown): Bookmark | undefined {
  if (!isRecord(value) || typeof value['page'] !== 'number' || !isPage(value['page'])) {
    return undefined
  }
  const createdAt = number(value['createdAt'], 0, 0, Number.MAX_SAFE_INTEGER)
  const out: Bookmark = {
    id: typeof value['id'] === 'string' && value['id'] !== '' ? value['id'] : `b${createdAt}-${value['page']}`,
    page: value['page'],
    color: pick(value['color'], BOOKMARK_COLORS, 'gold'),
    createdAt,
  }
  if (typeof value['surah'] === 'number' && typeof value['ayah'] === 'number') {
    out.surah = value['surah']
    out.ayah = value['ayah']
  }
  if (typeof value['label'] === 'string') {
    out.label = value['label']
  }

  return out
}

/**
 * Settings as stored, from any earlier version or a hand-edited file, made whole:
 * unknown keys dropped, bad values replaced by defaults. Never throws.
 * A future v2 adds a step here that turns v1 into v2.
 */
export function migrateSettings(stored: unknown): Settings {
  const raw = isRecord(stored) ? stored : {}
  const d = DEFAULT_SETTINGS
  const defaults = agent(raw['agentDefaults'], d.agentDefaults)
  const agents: Record<string, AgentSettings> = {}
  if (isRecord(raw['agents'])) {
    for (const [id, value] of Object.entries(raw['agents'])) {
      agents[id] = agent(value, defaults)
    }
  }
  const alerts = isRecord(raw['alerts']) ? raw['alerts'] : {}

  return {
    v: 1,
    page: typeof raw['page'] === 'number' ? clampPage(raw['page']) : d.page,
    bookmarks: Array.isArray(raw['bookmarks'])
      ? raw['bookmarks']
          .map(bookmark)
          .filter((b, i, all): b is Bookmark => b !== undefined && all.findIndex(other => other?.id === b.id) === i)
      : [],
    theme: pick(raw['theme'], [...THEMES, 'auto'] as const, d.theme),
    focusMode: boolean(raw['focusMode'], d.focusMode),
    reading: reading(raw['reading']),
    lastAyah: ayahRef(raw['lastAyah']),
    tafsir: TAFSIR_IDS.includes(raw['tafsir'] as TafsirId) ? (raw['tafsir'] as TafsirId) : null,
    reciter: reciterId(raw['reciter']) ?? d.reciter,
    favoriteReciters: Array.isArray(raw['favoriteReciters'])
      ? [...new Set(raw['favoriteReciters'].map(reciterId).filter((id): id is string => id !== undefined))]
      : [],
    speed: pick(raw['speed'], SPEEDS, d.speed),
    pageSound: boolean(raw['pageSound'], d.pageSound),
    reciteAlert: boolean(raw['reciteAlert'], d.reciteAlert),
    reciteKeep: boolean(raw['reciteKeep'], d.reciteKeep),
    reciteFirstWords: boolean(raw['reciteFirstWords'], d.reciteFirstWords),
    fit: pick(raw['fit'], ['auto', 'page', 'width'] as const, d.fit),
    zoom: clampZoom(number(raw['zoom'], d.zoom, 0, Number.MAX_SAFE_INTEGER)),
    weight: pick(raw['weight'], WEIGHTS, d.weight),
    spread: pick(raw['spread'], ['auto', 'single', 'double'] as const, d.spread),
    language: pick(raw['language'], ['ar', 'en'] as const, d.language),
    pack: typeof raw['pack'] === 'string' && raw['pack'] !== '' ? raw['pack'] : d.pack,
    agents,
    agentDefaults: defaults,
    alerts: {
      // Before there was a choice, "bring to the front" was on or off.
      openStyle: pick(alerts['openStyle'], ['front', 'behind', 'notify'] as const, alerts['focusOnOpen'] === false ? 'behind' : d.alerts.openStyle),
      onlyWhenIdle: boolean(alerts['onlyWhenIdle'], d.alerts.onlyWhenIdle),
      notify: boolean(alerts['notify'], d.alerts.notify),
      notifyWhenClosed: boolean(alerts['notifyWhenClosed'], d.alerts.notifyWhenClosed),
      sound: boolean(alerts['sound'], d.alerts.sound),
    },
  }
}

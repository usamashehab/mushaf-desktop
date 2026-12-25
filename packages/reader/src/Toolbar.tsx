import type { ReactNode } from 'react'

import { ALargeSmall, ArrowLeft, ArrowRight, BookOpen, BookOpenText, Bookmark, ChevronDown, ChevronLeft, ChevronRight, Headphones, Mic, Search, Settings2 } from 'lucide-react'

import { useReader } from './context.tsx'

/** What the reader can do beside reading, each the same on a computer's bar and a phone's. */
export interface Tools {
  /** Nothing where there is no library to read or hear from. */
  onTafsir: (() => void) | undefined
  onListen: (() => void) | undefined
  onRecite: () => void
  onDisplay: () => void
  isTafsirOn: boolean
  isListenOn: boolean
  isReciteOn: boolean
  isDisplayOn: boolean
}

interface ToolProps {
  icon: ReactNode
  label: string
  shortcut?: string
  isOn: boolean
  onClick: () => void
  /** On a computer, the label shows beside the icon, not only when pointed at. */
  isNamed?: boolean
}

function Tool({ icon, label, shortcut, isOn, onClick, isNamed = true }: ToolProps) {
  return (
    <button type="button" className={`tool${isOn ? ' is-on' : ''}${isNamed ? ' is-named' : ''}`} onClick={onClick} aria-pressed={isOn} aria-label={label} title={shortcut ? `${label} (${shortcut})` : label}>
      {icon}
      <span>{label}</span>
    </button>
  )
}

function ToolButtons({ tools, isPhone = false }: { tools: Tools; isPhone?: boolean }) {
  const { t } = useReader()
  const size = isPhone ? 22 : 19

  return (
    <>
      {tools.onTafsir ? <Tool icon={<BookOpenText size={size} aria-hidden="true" />} label={t.tafsir} shortcut="T" isOn={tools.isTafsirOn} onClick={tools.onTafsir} isNamed={isPhone} /> : null}
      {tools.onListen ? <Tool icon={<Headphones size={size} aria-hidden="true" />} label={t.listen} shortcut="P" isOn={tools.isListenOn} onClick={tools.onListen} /> : null}
      <Tool icon={<Mic size={size} aria-hidden="true" />} label={t.recite} shortcut="R" isOn={tools.isReciteOn} onClick={tools.onRecite} />
      <Tool icon={<ALargeSmall size={size + 2} aria-hidden="true" />} label={t.display} isOn={tools.isDisplayOn} onClick={tools.onDisplay} isNamed={isPhone} />
    </>
  )
}

interface TopBarProps {
  isPhone: boolean
  surah: number
  juz: number
  page: number
  isIndexOn: boolean
  onIndex: () => void
  isBookmarked: boolean
  onBookmark: () => void
  isSettingsOn: boolean
  onSettings: () => void
  /** On a phone the search takes the whole bar, once asked for. */
  isSearching: boolean
  onSearch: (on: boolean) => void
  search: ReactNode
  tools: Tools
  /** The day's goal and the agents at work, beside the place. */
  children: ReactNode
}

/** Where the reader is, the search, and on a computer the tools; on a phone those are in the bottom bar. */
export function TopBar(props: TopBarProps) {
  const { t, n, surahName, settings } = useReader()
  const { isPhone, isSearching, isBookmarked } = props
  const Back = settings.language === 'ar' ? ArrowRight : ArrowLeft

  return (
    <header className={`top-bar${isSearching ? ' is-searching' : ''}`}>
      <div className="top-bar-start">
        <button type="button" className={`location${props.isIndexOn ? ' is-on' : ''}`} onClick={props.onIndex} title={`${t.index} (I)`} aria-label={`${t.index}: ${surahName(props.surah)}`} aria-expanded={props.isIndexOn}>
          <BookOpen size={21} aria-hidden="true" />
          <span className="location-text">
            <span className="location-surah">
              {surahName(props.surah)}
              <ChevronDown size={14} aria-hidden="true" />
            </span>
            <span className="location-sub">
              {t.page} {n(props.page)}
              {t.between}
              {t.juz} {n(props.juz)}
            </span>
          </span>
        </button>
        {props.children}
      </div>
      {isPhone && isSearching ? (
        <button type="button" className="icon-button" onClick={() => props.onSearch(false)} title={t.back} aria-label={t.back}>
          <Back size={22} />
        </button>
      ) : null}
      {props.search}
      <div className="top-bar-end">
        {isPhone ? (
          <button type="button" className="icon-button" onClick={() => props.onSearch(true)} title={t.searchShort} aria-label={t.searchShort}>
            <Search size={21} />
          </button>
        ) : (
          <ToolButtons tools={props.tools} />
        )}
        <button type="button" className={`icon-button${isBookmarked ? ' is-on' : ''}`} onClick={props.onBookmark} title={`${isBookmarked ? t.removeBookmark : t.addBookmark} (B)`} aria-label={isBookmarked ? t.removeBookmark : t.addBookmark} aria-pressed={isBookmarked}>
          <Bookmark size={isPhone ? 21 : 19} fill={isBookmarked ? 'currentColor' : 'none'} />
        </button>
        <button type="button" className={`icon-button${props.isSettingsOn ? ' is-on' : ''}`} onClick={props.onSettings} title={t.settings} aria-label={t.settings}>
          <Settings2 size={isPhone ? 21 : 19} />
        </button>
      </div>
    </header>
  )
}

/** A phone's tools, under the thumb. */
export function BottomBar({ tools }: { tools: Tools }) {
  const { t } = useReader()

  return (
    <nav className="bottom-bar" aria-label={t.appName}>
      <ToolButtons tools={tools} isPhone />
    </nav>
  )
}

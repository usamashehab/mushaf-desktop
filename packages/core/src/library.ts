import reciters from '../../../data/reciters.json' with { type: 'json' }
import type { Language } from './settings.ts'
import { foldArabic, foldLatin } from './text.ts'
import type { AyahRef, QuranMeta } from './types.ts'

/**
 * The tafsirs the reader offers: those the scholars of Ahl al-Sunnah rely on.
 * Al-Muyassar is the King Fahd Complex's; al-Sa'di's and Ibn Kathir's are classics
 * of the tafsir by narration; in English, Ibn Kathir's as abridged by Darussalam.
 */
export const TAFSIRS = [
  { id: 'muyassar', language: 'ar' },
  { id: 'saadi', language: 'ar' },
  { id: 'ibn-kathir-ar', language: 'ar' },
  { id: 'ibn-kathir-en', language: 'en' },
] as const satisfies readonly { id: string; language: Language }[]

export type TafsirId = (typeof TAFSIRS)[number]['id']

export const TAFSIR_IDS: readonly TafsirId[] = TAFSIRS.map(tafsir => tafsir.id)

/** How a recitation is given: at reading pace, slow and melodious, or to repeat after. */
export type ReciterStyle = 'murattal' | 'mujawwad' | 'muallim' | 'featured' | 'archival'

/** A line of data/reciters.json: code, Arabic and Latin name, style, and the surahs it lacks. */
export type ReciterRow = [code: string, arabic: string, latin: string, style: ReciterStyle, missing?: number[]]

/** One recitation of a reciter's, of the whole Mushaf or some surahs of it. */
export interface Reciter {
  /** Its code at MP3Quran: "mishary-alafasy/r1". */
  id: string
  nameArabic: string
  nameLatin: string
  style: ReciterStyle
  /** The surahs it lacks. */
  missing: readonly number[]
}

/** Every recitation the reader offers, by the reciter's name; the riwayah of Hafs, as the pages are. */
export const RECITERS: readonly Reciter[] = (reciters as ReciterRow[]).map(([id, nameArabic, nameLatin, style, missing = []]) => ({
  id,
  nameArabic,
  nameLatin,
  style,
  missing,
}))

const byId = new Map(RECITERS.map(reciter => [reciter.id, reciter]))

export const DEFAULT_RECITER = 'mishary-alafasy/r1'

/** The best known, offered first. */
export const KNOWN_RECITERS: readonly string[] = [
  DEFAULT_RECITER,
  'mahmoud-husary/r1',
  'muhammad-minshawi/r1',
  'abdulbasit-abdulsamad/r3',
  'maher-muaiqly/r1',
  'abdulrahman-sudais/r1',
  'saud-shuraim/r1',
  'saad-ghamdi/r1',
  'yasser-dosari/r1',
  'ali-hudhaifi/r1',
  'muhammad-ayyub/r1',
  'ahmad-ajmi/r1',
]

/** What the reciters were called when there were six. */
const OLD_IDS: Record<string, string> = {
  alafasy: DEFAULT_RECITER,
  husary: 'mahmoud-husary/r1',
  minshawi: 'muhammad-minshawi/r1',
  abdulbaset: 'abdulbasit-abdulsamad/r3',
  sudais: 'abdulrahman-sudais/r1',
  shuraim: 'saud-shuraim/r1',
}

/** The id of a reciter as stored, by any name it has had; undefined for one not offered. */
export function reciterId(stored: unknown): string | undefined {
  const id = typeof stored === 'string' ? (OLD_IDS[stored] ?? stored) : ''

  return byId.has(id) ? id : undefined
}

export const reciterOf = (id: string): Reciter => (byId.get(id) ?? byId.get(DEFAULT_RECITER)) as Reciter

/** Whether a recitation has a surah. */
export const hasSurah = (reciter: Reciter, surah: number) => !reciter.missing.includes(surah)

/**
 * An Arabic name in Latin letters as it sounds, since no two people spell one alike:
 * Hussary, Husari and Al-Husary; Alafasy and Al-Afasi. Without its vowels, and no letter twice.
 */
const sound = (name: string) =>
  foldLatin(name)
    .replace(/[aeiouy]/g, '')
    .replace(/q/g, 'k')
    .replace(/(.)\1+/g, '$1')

/** The reciters whose name has every word typed, in Arabic or Latin letters; all of them for nothing typed. */
export function findReciters(typed: string): Reciter[] {
  const arabic = foldArabic(typed).split(' ').filter(Boolean)
  const latin = typed.split(/\s+/).map(foldLatin).filter(Boolean)
  if (arabic.length === 0 && latin.length === 0) {
    return [...RECITERS]
  }

  return RECITERS.filter(reciter => {
    const name = foldArabic(reciter.nameArabic)
    // The id holds another spelling of the name.
    const spelled = `${foldLatin(reciter.nameLatin)} ${foldLatin(reciter.id)}`
    const said = sound(reciter.nameLatin)
    const isIn = (word: string) => spelled.includes(word) || (sound(word).length >= 3 && said.includes(sound(word)))

    return (arabic.length > 0 && arabic.every(word => name.includes(word))) || (latin.length > 0 && latin.every(isIn))
  })
}

/** The tafsir chosen, or the one in the interface's language. */
export const tafsirOf = (settings: { tafsir: TafsirId | null; language: Language }): TafsirId =>
  settings.tafsir ?? (settings.language === 'en' ? 'ibn-kathir-en' : 'muyassar')

/** The ayah `by` ayahs on, across surahs; undefined past the first or last ayah. */
export function stepAyah(meta: QuranMeta, { surah, ayah }: AyahRef, by: 1 | -1): AyahRef | undefined {
  const count = meta.surahs[surah - 1]?.ayahCount ?? 0
  if (by === 1) {
    return ayah < count ? { surah, ayah: ayah + 1 } : surah < meta.surahs.length ? { surah: surah + 1, ayah: 1 } : undefined
  }
  if (ayah > 1) {
    return { surah, ayah: ayah - 1 }
  }
  const before = meta.surahs[surah - 2]

  return before ? { surah: surah - 1, ayah: before.ayahCount } : undefined
}

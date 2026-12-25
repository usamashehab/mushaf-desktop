import type { AyahRef, TafsirId } from '@mushaf/core'
import type { Library, Recitation, TafsirPassage } from '@mushaf/reader'

// Tafsir and translation from Quran.com's API; the recitations, with when each ayah and
// word is heard, from MP3Quran's. Both are free, need no key and allow any origin.
const API = 'https://api.quran.com/api/v4'
const RECITATIONS = 'https://api.mp3quran.net/v4/recitations'
const AUDIO = 'https://cdn.mp3quran.net/audio'
/** Where the library reaches: its APIs, and where the recitations play from. */
export const LIBRARY_ORIGINS = { connect: ['https://api.quran.com', 'https://api.mp3quran.net'], media: ['https://cdn.mp3quran.net'] }

/** Quran.com's resource ids. */
const TAFSIR_RESOURCES: Record<TafsirId, number> = {
  muyassar: 16,
  saadi: 91,
  'ibn-kathir-ar': 14,
  'ibn-kathir-en': 169,
}
const SAHEEH_INTERNATIONAL = 20
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const key = ({ surah, ayah }: AyahRef) => `${surah}:${ayah}`

function ayahOf(verseKey: string): AyahRef | undefined {
  const [surah, ayah] = verseKey.split(':').map(Number)

  return surah && ayah ? { surah, ayah } : undefined
}

/** Fetches each URL once; a failure is forgotten, so asking again tries again. */
function cachedJson(fetcher: typeof fetch) {
  const cache = new Map<string, Promise<unknown>>()

  return (url: string) => {
    let response = cache.get(url)
    if (!response) {
      response = fetcher(url).then(reply => {
        if (!reply.ok) {
          throw new Error(`${url}: ${reply.status}`)
        }

        return reply.json() as Promise<unknown>
      })
      response.catch(() => cache.delete(url))
      cache.set(url, response)
    }

    return response
  }
}

export function parseTafsir(body: unknown, asked: AyahRef): TafsirPassage {
  const tafsir = isRecord(body) && isRecord(body['tafsir']) ? body['tafsir'] : undefined
  if (!tafsir || typeof tafsir['text'] !== 'string') {
    throw new Error('No tafsir in the reply')
  }
  const ayahs = (isRecord(tafsir['verses']) ? Object.keys(tafsir['verses']) : [])
    .map(ayahOf)
    .filter((ayah): ayah is AyahRef => ayah !== undefined)
    .sort((a, b) => a.surah - b.surah || a.ayah - b.ayah)

  return { ayahs: ayahs.length > 0 ? ayahs : [asked], html: tafsir['text'] }
}

/**
 * Where MP3Quran's text parts words otherwise than the Mushaf prints them. In these ayahs
 * its words from the first number on are printed one place back, two of them sharing the
 * place before: "بعد ما", "إل ياسين" are printed as one.
 */
const JOINED_IN_PRINT: Record<string, number> = { '2:181': 4, '8:6': 5, '13:37': 9, '37:130': 4 }
/** And here its one word "لوما" is printed as two, so those after it are one place on. */
const PARTED_IN_PRINT = '15:7'

/** The place a word is printed in its ayah, from its place in MP3Quran's text. */
function printedPosition(place: string, position: number): number {
  const joined = JOINED_IN_PRINT[place]
  if (joined !== undefined && position >= joined) {
    return position - 1
  }

  return place === PARTED_IN_PRINT && position > 1 ? position + 1 : position
}

const rows = (body: unknown, key: string): number[][] => {
  const data = isRecord(body) && isRecord(body['data']) ? body['data'][key] : undefined

  return (Array.isArray(data) ? data : []).filter(
    (row): row is number[] => Array.isArray(row) && row.length >= 3 && row.every(value => typeof value === 'number'),
  )
}

/**
 * A surah as a reciter recites it, from its ayahs' times ([ayah, from, to]) and its
 * words' ([ayah, word, from, to, …]), in the order heard: an ayah said twice is there
 * twice. What is said before the first ayah (numbered 0 and -1) is left out.
 */
export function parseRecitation(audio: string, surah: number, ayahTimings: unknown, wordTimings: unknown): Recitation {
  const words = rows(wordTimings, 'words')
    .filter(row => row.length >= 4)
    .map(([ayah = 0, word = 0, from = 0, to = 0]) => ({ ayah, position: printedPosition(`${surah}:${ayah}`, word), from, to }))
  const ayahs = rows(ayahTimings, 'ayahs')
    .filter(([ayah = 0, from = 0, to = 0]) => ayah >= 1 && to > from)
    .map(([ayah = 0, from = 0, to = 0]) => ({
      ayah,
      from,
      to,
      words: words.filter(word => word.ayah === ayah && word.from >= from && word.from < to).map(({ position, from, to }) => ({ position, from, to })),
    }))
  if (ayahs.length === 0) {
    throw new Error('No ayah is timed in the reply')
  }

  return { audio, ayahs }
}

/** The library: tafsir and translation from Quran.com, recitations from MP3Quran. */
export function onlineLibrary(fetcher: typeof fetch = (...args) => fetch(...args)): Library {
  const json = cachedJson(fetcher)

  return {
    tafsir: async (tafsir, ayah) => parseTafsir(await json(`${API}/tafsirs/${TAFSIR_RESOURCES[tafsir]}/by_ayah/${key(ayah)}`), ayah),
    translation: async ayah => {
      const body = await json(`${API}/quran/translations/${SAHEEH_INTERNATIONAL}?verse_key=${key(ayah)}`)
      const first = isRecord(body) && Array.isArray(body['translations']) ? (body['translations'][0] as unknown) : undefined
      if (!isRecord(first) || typeof first['text'] !== 'string') {
        throw new Error('No translation in the reply')
      }

      return first['text']
    },
    recitation: async (reciter, surah) => {
      const timings = `${RECITATIONS}/${reciter}/surahs/${surah}`
      const [ayahs, words] = await Promise.all([
        json(`${timings}/ayah-timings`),
        // Without its words' times, a recitation still plays, with its ayahs lit.
        json(`${timings}/word-timings`).catch(() => undefined),
      ])

      return parseRecitation(`${AUDIO}/${reciter}/${String(surah).padStart(3, '0')}.mp3`, surah, ayahs, words)
    },
  }
}

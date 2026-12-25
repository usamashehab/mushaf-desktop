// Builds data/reciters.json from the MP3Quran API: every recitation in the riwayah of
// Hafs, the one the Mushaf's pages are written in, whose words are timed.
//
//   pnpm build-reciters
//
// Apart from build-data, as the list grows upstream: a rebuild there must give the same data.

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { DEFAULT_RECITER, KNOWN_RECITERS, type QuranMeta, type ReciterRow } from '@mushaf/core'

const API = 'https://api.mp3quran.net/v4'
const DATA = join(import.meta.dirname, '..', '..', '..', 'data')
const OUT = join(DATA, 'reciters.json')
const { surahs } = JSON.parse(await readFile(join(DATA, 'quran-meta.json'), 'utf8')) as QuranMeta
const SURAHS = 114
const AT_ONCE = 6

interface RecitationReply {
  code: string
  reciter: { code: string }
  style: string
  coverage: { surahs: number[] }
}

interface ReciterReply {
  code: string
  name: string
  name_latin: string
}

async function get<T>(path: string): Promise<T> {
  const reply = await ask(`${API}${path}`)
  if (!reply.ok) {
    throw new Error(`${path}: ${reply.status}`)
  }

  return ((await reply.json()) as { data: T }).data
}

/** Asks again a few times when the server is only busy, or not reached: a recording is left out for not being there, not for that. */
async function ask(url: string, options?: RequestInit): Promise<Response> {
  for (let tries = 1; ; tries++) {
    const reply = await fetch(url, options).catch((error: Error) => error)
    if (reply instanceof Response && reply.status !== 408 && reply.status !== 429 && reply.status < 500) {
      return reply
    }
    if (tries === 5) {
      throw new Error(`${url}: ${reply instanceof Response ? reply.status : String(reply.cause ?? reply)}`)
    }
    await new Promise(resolve => setTimeout(resolve, tries * 5000))
  }
}

/**
 * Whether a surah of it plays from the address the app uses, with its words timed, from
 * end to end: a few recordings are of a passage alone.
 */
async function isWhole({ code, coverage }: RecitationReply): Promise<boolean> {
  const surah = coverage.surahs.at(-1)
  if (surah === undefined) {
    return false
  }
  const audio = await ask(`https://cdn.mp3quran.net/audio/${code}/${String(surah).padStart(3, '0')}.mp3`, { method: 'HEAD', redirect: 'manual' })
  const timings = await ask(`${API}/recitations/${code}/surahs/${surah}/word-timings`)
  for (const { status, url } of [audio, timings]) {
    // Not there, or moved elsewhere, is an answer; anything else is a question for whoever runs this.
    if (status >= 400 && status !== 403 && status !== 404) {
      throw new Error(`${url}: ${status}`)
    }
  }
  const { words } = timings.ok ? ((await timings.json()) as { data: { words: number[][] } }).data : { words: [] }

  const ayahs = new Set(words.map(([ayah]) => ayah)).size

  // One may leave out an ayah: Al-Fatihah's basmala, said but not counted.
  return audio.status === 200 && ayahs >= (surahs[surah - 1]?.ayahCount ?? 0) - 1
}

/** Names as the API has them, less a title or a stray letter form some carry. */
const arabicName = (name: string) => name.replace(/^شيخ /, '').replaceAll('ی', 'ي').replace(/\s+/g, ' ').trim()

const [recitations, reciters] = await Promise.all([
  get<RecitationReply[]>('/recitations?riwayah=hafs&all=true'),
  get<ReciterReply[]>('/reciters?locale=ar&all=true'),
])
const names = new Map(reciters.map(reciter => [reciter.code, reciter]))
const rows: ReciterRow[] = []
const left: string[] = []
for (let i = 0; i < recitations.length; i += AT_ONCE) {
  const batch = recitations.slice(i, i + AT_ONCE)
  const whole = await Promise.all(batch.map(isWhole))
  batch.forEach((one, j) => {
    const reciter = names.get(one.reciter.code)
    if (!whole[j] || !reciter) {
      left.push(one.code)

      return
    }
    const has = new Set(one.coverage.surahs)
    const missing = Array.from({ length: SURAHS }, (_, n) => n + 1).filter(surah => !has.has(surah))
    rows.push([one.code, arabicName(reciter.name), reciter.name_latin.trim(), one.style, ...(missing.length > 0 ? [missing] : [])] as ReciterRow)
  })
}
rows.sort((a, b) => a[1].localeCompare(b[1], 'ar') || a[0].localeCompare(b[0]))
for (const id of [DEFAULT_RECITER, ...KNOWN_RECITERS]) {
  if (!rows.some(([code]) => code === id)) {
    throw new Error(`${id}, which the app counts on, is not in the list`)
  }
}
await writeFile(OUT, `[\n${rows.map(row => JSON.stringify(row)).join(',\n')}\n]\n`)
console.log(`data/reciters.json: ${rows.length} recitations by ${new Set(rows.map(row => row[0].split('/')[0])).size} reciters; left out: ${left.join(', ') || 'none'}`)

import { describe, expect, test } from 'vitest'

import { parseRecitation, parseTafsir, onlineLibrary } from '../src/library.ts'

// Replies as Quran.com and MP3Quran give them, cut down.

describe('the library', () => {
  test('a tafsir passage lists the ayahs it explains together, in order', () => {
    const reply = { tafsir: { verses: { '2:33': { id: 40 }, '2:31': { id: 38 }, '2:32': { id: 39 } }, text: '<h2>The Virtue of Adam</h2><p>…</p>' } }
    expect(parseTafsir(reply, { surah: 2, ayah: 32 })).toEqual({
      ayahs: [
        { surah: 2, ayah: 31 },
        { surah: 2, ayah: 32 },
        { surah: 2, ayah: 33 },
      ],
      html: '<h2>The Virtue of Adam</h2><p>…</p>',
    })
    expect(() => parseTafsir({ tafsir: {} }, { surah: 1, ayah: 1 })).toThrow()
  })

  const audio = 'https://cdn.mp3quran.net/audio/mishary-alafasy/r1/001.mp3'
  const ayahs = (...ayahs: unknown[]) => ({ data: { ayahs } })
  const words = (...words: unknown[]) => ({ data: { words } })

  test('a recitation gives each ayah and each word its time, skipping what is malformed', () => {
    // Before the first ayah, the isti'adha is numbered -1 and the basmala 0.
    const recitation = parseRecitation(
      audio,
      1,
      ayahs([-1, 0, 500], [1, 500, 6090], ['2', 0, 1], [2, 6090, 6090]),
      words([1, 1, 500, 980, 1], [1, 2, 980, 1409, 1], [1, 3]),
    )
    expect(recitation).toEqual({
      audio,
      ayahs: [{ ayah: 1, from: 500, to: 6090, words: [{ position: 1, from: 500, to: 980 }, { position: 2, from: 980, to: 1409 }] }],
    })
    expect(() => parseRecitation(audio, 1, { error: 'none' }, undefined)).toThrow()
  })

  test('an ayah said twice is there twice, each time with its own words', () => {
    const { ayahs: said } = parseRecitation(audio, 2, ayahs([5, 0, 100], [5, 100, 200]), words([5, 1, 10, 50, 1], [5, 1, 110, 150, 2]))
    expect(said.map(one => one.words)).toEqual([[{ position: 1, from: 10, to: 50 }], [{ position: 1, from: 110, to: 150 }]])
  })

  test('words are placed where the Mushaf prints them, where it parts them otherwise', () => {
    const positions = (surah: number, ayah: number, count: number) =>
      parseRecitation(audio, surah, ayahs([ayah, 0, 1000]), words(...Array.from({ length: count }, (_, i) => [ayah, i + 1, i * 10, i * 10 + 10, 1]))).ayahs[0]?.words.map(
        word => word.position,
      )
    expect(positions(37, 130, 4)).toEqual([1, 2, 3, 3])
    expect(positions(15, 7, 3)).toEqual([1, 3, 4])
    expect(positions(15, 8, 3)).toEqual([1, 2, 3])
  })

  test("without its words' times a recitation still plays; without its ayahs' it does not", async () => {
    const library = onlineLibrary(async url =>
      String(url).endsWith('/word-timings') || String(url).includes('/surahs/2/') ? new Response('', { status: 500 }) : Response.json(ayahs([1, 0, 900])),
    )
    expect(await library.recitation('mishary-alafasy/r1', 1)).toEqual({ audio, ayahs: [{ ayah: 1, from: 0, to: 900, words: [] }] })
    await expect(library.recitation('mishary-alafasy/r1', 2)).rejects.toThrow()
  })

  test('each address is fetched once, and a failure is tried again', async () => {
    const asked: string[] = []
    let fail = true
    const library = onlineLibrary(async url => {
      asked.push(String(url))
      if (fail) {
        fail = false

        return new Response('', { status: 503 })
      }

      return Response.json({ translations: [{ text: 'Allah - there is no deity except Him' }] })
    })
    await expect(library.translation({ surah: 2, ayah: 255 })).rejects.toThrow()
    expect(await library.translation({ surah: 2, ayah: 255 })).toBe('Allah - there is no deity except Him')
    expect(await library.translation({ surah: 2, ayah: 255 })).toBe('Allah - there is no deity except Him')
    expect(asked).toEqual([
      'https://api.quran.com/api/v4/quran/translations/20?verse_key=2:255',
      'https://api.quran.com/api/v4/quran/translations/20?verse_key=2:255',
    ])
  })
})

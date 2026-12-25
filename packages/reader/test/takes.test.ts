import { describe, expect, test } from 'vitest'

import { reciteIndex, type PackLayout, type SearchText } from '@mushaf/core'

import { quietest, takesWith, toWav, type Takes } from '../src/takes.ts'

import layout from '../../../data/packs/qcf-v2/layout.json' with { type: 'json' }
import searchText from '../../../data/search-text.json' with { type: 'json' }

const words = reciteIndex(searchText as SearchText, layout as unknown as PackLayout).words({ surah: 112, ayah: 1 }, { surah: 112, ayah: 4 })
const tokens = words.map(word => word.token)
const upTo = (ayah: number) => words.filter(word => word.ayah <= ayah).length
const said = (from: number, to: number) => words.slice(from, to).map(word => word.token).join(' ')
const none: Takes = new Map()

describe("an ayah's place in a recital's sound", () => {
  test('is that of its stretch, one ayah to a pause', () => {
    const first = takesWith(none, words, tokens, said(0, upTo(1)), { from: 1, to: 4 }, 0, upTo(1))
    const both = takesWith(first, words, tokens, said(upTo(1), upTo(2)), { from: 5, to: 7 }, upTo(1), upTo(2))
    expect([...both]).toEqual([
      [1, [{ from: 1, to: 4, slackFrom: 0, slackTo: 0 }]],
      [2, [{ from: 5, to: 7, slackFrom: 0, slackTo: 0 }]],
    ])
  })

  test('is told by its words, two ayahs to a stretch, and one goes on from where the other ends', () => {
    const takes = takesWith(none, words, tokens, said(0, upTo(2)), { from: 0, to: 6 }, 0, upTo(2))
    const [one, two] = [takes.get(1)?.[0], takes.get(2)?.[0]]
    expect(one?.to).toBeCloseTo(two?.from ?? 0)
    expect(one?.to).toBeGreaterThan(2)
    expect(one?.to).toBeLessThan(4.5)
    expect(one).toMatchObject({ from: 0, slackFrom: 0 })
    expect(one?.slackTo).toBeGreaterThan(0)
  })

  test('has a mistake and what was said after it, but is begun again with its ayah', () => {
    // Four words, the third missed: stopped at it, then gone on from it.
    const missed = takesWith(none, words, tokens, said(0, 2), { from: 0, to: 3 }, 0, 2)
    expect(takesWith(missed, words, tokens, said(2, 4), { from: 5, to: 8 }, 2, 4).get(1)).toMatchObject([{ from: 0, to: 8 }])
    expect(takesWith(missed, words, tokens, said(0, 4), { from: 5, to: 10 }, 2, 4).get(1)).toMatchObject([{ from: 5, to: 10 }])
  })

  test('leaves out a long silence, and keeps its start when a cut stretch says it once more', () => {
    const half = takesWith(none, words, tokens, said(0, 2), { from: 0, to: 2 }, 0, 2)
    expect(takesWith(half, words, tokens, said(2, 4), { from: 1797, to: 1800 }, 2, 4).get(1)).toMatchObject([
      { from: 0, to: 2 },
      { from: 1797, to: 1800 },
    ])
    const at = upTo(1)
    const begun = takesWith(none, words, tokens, said(0, at + 1), { from: 0, to: 8 }, 0, at + 1)
    const start = begun.get(2)?.[0]?.from as number
    expect(start).toBeLessThan(7)
    expect(takesWith(begun, words, tokens, `… ${said(at, upTo(2))}`, { from: 7.01, to: 12 }, at + 1, upTo(2)).get(2)).toMatchObject([{ from: start, to: 12 }])
  })

  test('is gone on with, not begun again, by a word that is its first one too', () => {
    const words = reciteIndex(searchText as SearchText, layout as unknown as PackLayout).words({ surah: 2, ayah: 14 }, { surah: 2, ayah: 14 })
    const tokens = words.map(word => word.token)
    const said = (from: number, to?: number) => tokens.slice(from, to).join(' ')
    const parts: [string, number, number, number, number][] = [
      [said(0, 6), 0, 10, 0, 6],
      [said(6, 7), 11, 12, 6, 7],
      [said(7), 13, 23, 7, tokens.length],
    ]
    const takes = parts.reduce((takes, [text, from, to, came, got]) => takesWith(takes, words, tokens, text, { from, to }, came, got), none)
    expect(takes.get(14)).toMatchObject([{ from: 0, to: 23 }])
  })

  test('is of the words to recite, though the text after them has the same, or another ayah is said', () => {
    const index = reciteIndex(searchText as SearchText, layout as unknown as PackLayout)
    const ofAyah = (surah: number, ayah: number) => {
      const words = index.words({ surah, ayah }, { surah, ayah })

      return { words, own: words.map(word => word.token), tokens: [...words.map(word => word.token), ...index.after({ surah, ayah })] }
    }
    const same = ofAyah(55, 47)
    const begun = takesWith(none, same.words, same.tokens, same.own.slice(0, 2).join(' '), { from: 0, to: 2 }, 0, 2)
    expect(takesWith(begun, same.words, same.tokens, same.own.join(' '), { from: 3, to: 7 }, 2, 4).get(47)).toMatchObject([{ from: 3, to: 7 }])
    for (const [surah, ayah] of [[40, 64], [37, 38]] as const) {
      const { words, own, tokens } = ofAyah(surah, ayah)
      const next = tokens.slice(own.length, own.length * 2)
      const letters = (some: string[]) => some.join('').length
      const take = takesWith(none, words, tokens, [...own, ...next].join(' '), { from: 0, to: 10 }, 0, own.length).get(ayah)?.[0]
      expect(take?.from).toBe(0)
      expect(take?.to).toBeCloseTo((10 * letters(own)) / letters([...own, ...next]))
    }
    const ikhlas = ofAyah(112, 1)
    const heard = (more: string) => takesWith(none, ikhlas.words, ikhlas.tokens, `${ikhlas.own.join(' ')} ${more}`, { from: 0, to: 10 }, 0, 4).get(1)?.[0]
    for (const more of ['قل أعوذ برب الفلق', 'الله الصمد لم يلد ولم يولد ولم يكن له كفوا أحد']) {
      expect(heard(more)?.from).toBe(0)
      expect(heard(more)?.to).toBeLessThan(6)
    }
  })

  test('has no words said past a mistake, nor an ayah gone back to', () => {
    const at = upTo(1)
    const stopped = takesWith(none, words, tokens, [said(0, at), said(upTo(2), upTo(3))].join(' '), { from: 0, to: 9 }, 0, at)
    expect([...stopped.keys()]).toEqual([1])
    const again = takesWith(stopped, words, tokens, said(0, upTo(2)), { from: 10, to: 16 }, at, upTo(2))
    expect(again.get(1)).toEqual(stopped.get(1))
    expect(again.get(2)?.[0]?.to).toBe(16)
  })
})

describe('the sound cut out', () => {
  test('is cut where it is quietest', () => {
    const sound = new Int16Array(32_000).fill(5000)
    sound.fill(3, 20_000, 23_000)
    // From half a sample too: an odd number of them has its middle there.
    for (const from of [0, 16_000.5]) {
      const at = quietest(sound, from, sound.length)
      expect(at).toBeGreaterThan(20_000)
      expect(at).toBeLessThan(23_000)
    }
  })

  test('is a WAV, made louder if it was quiet', () => {
    const bytes = new DataView(toWav(new Int16Array([1000, -2900, 0])))
    expect(String.fromCharCode(...[0, 1, 2, 3].map(i => bytes.getUint8(i)))).toBe('RIFF')
    expect(bytes.getUint32(24, true)).toBe(16_000)
    expect(bytes.byteLength).toBe(50)
    expect(bytes.getInt16(46, true)).toBe(-29_000)
  })
})

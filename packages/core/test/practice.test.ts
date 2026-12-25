import { describe, expect, test } from 'vitest'

import {
  afterRetry,
  countOutcomes,
  firstWords,
  gradeRecital,
  isComplete,
  nextToShow,
  outcomesOf,
  printedKey,
  printedWords,
  rangeOnPage,
  rangeToEnd,
  reciteIndex,
  restOfAyah,
  toGoOver,
  type PackLayout,
  type QuranMeta,
  type SearchText, followStretch, NOT_FOLLOWING, recitalOf } from '../src/index.ts'

import layoutJson from '../../../data/packs/qcf-v2/layout.json' with { type: 'json' }
import metaJson from '../../../data/quran-meta.json' with { type: 'json' }
import searchJson from '../../../data/search-text.json' with { type: 'json' }

const layout = layoutJson as PackLayout
const meta = metaJson as QuranMeta
const words = reciteIndex(searchJson as SearchText, layout).words({ surah: 67, ayah: 1 }, { surah: 67, ayah: 2 })
const expected = words.map(word => word.token)

describe('what to recite', () => {
  test('a page gives the ayahs that end on it, from the one chosen, within its surah', () => {
    expect(rangeOnPage(layout, 562, { surah: 67, ayah: 3 })).toEqual({ surah: 67, from: 3, to: 12 })
    // Page 604 ends three surahs.
    expect(rangeOnPage(layout, 604, { surah: 112, ayah: 1 })).toEqual({ surah: 112, from: 1, to: 4 })
    // Al-Baqarah 282 is a page by itself.
    expect(rangeOnPage(layout, 48, { surah: 2, ayah: 282 })).toEqual({ surah: 2, from: 282, to: 282 })
  })

  test('or to the end of the surah', () => {
    expect(rangeToEnd(meta, { surah: 67, ayah: 5 })).toEqual({ surah: 67, from: 5, to: 30 })
  })
})

describe('words shown on asking', () => {
  test('the next word is the first not reached; asked again, the one after', () => {
    const recital = gradeRecital(expected, ['تبارك', 'الذي'])
    const first = nextToShow(words, recital, new Set())
    expect(first).toBe(2)
    expect(nextToShow(words, recital, new Set([printedKey(words[2]!)]))).toBe(3)
  })

  test('the rest of the ayah stops at its end', () => {
    const rest = restOfAyah(words, 2)
    expect(rest[0]).toBe('67:1:3')
    expect(rest.every(key => key.startsWith('67:1:'))).toBe(true)
  })

  test('nothing is left to show at the end', () => {
    const recital = gradeRecital(expected, expected)
    expect(nextToShow(words, recital, new Set())).toBeUndefined()
  })

  test('a word shown is never counted right, though recited after; a mistake in it stays a mistake', () => {
    // "وخلق" said for "وهو", the fifth.
    const recital = gradeRecital(expected, ['تبارك', 'الذي', 'بيده', 'الملك', 'وخلق', 'على', 'كل'])
    const outcomes = outcomesOf(words, recital, new Set(['67:1:3', '67:1:5', '67:1:9']))
    const at = (position: number) => outcomes.find(word => word.ayah === 1 && word.position === position)?.outcome
    expect(at(2)).toBe('ok')
    expect(at(3)).toBe('shown')
    expect(at(5)).toBe('wrong')
    // Shown and never recited.
    expect(at(9)).toBe('shown')
    // Neither shown nor reached.
    expect(at(8)).toBeUndefined()
    expect(countOutcomes(outcomes)).toMatchObject({ shown: 3, wrong: 1 })
  })

  test('a word shown and then passed over was helped with, not forgotten', () => {
    const heard = expected.filter((_, i) => i !== 5)
    const passed = printedKey(words[5]!)
    expect(countOutcomes(outcomesOf(words, gradeRecital(expected, heard), new Set())).missed).toBe(1)
    expect(countOutcomes(outcomesOf(words, gradeRecital(expected, heard), new Set([passed])))).toMatchObject({ missed: 0, shown: 1 })
  })

  test("an ayah's first word given to everyone counts neither for nor against", () => {
    const given = firstWords(words)
    expect([...given]).toEqual(['67:1:1', '67:2:1'])
    const right = outcomesOf(words, gradeRecital(expected, expected), new Set(), given)
    expect(right.some(word => word.position === 1)).toBe(false)
    expect(countOutcomes(right)).toMatchObject({ shown: 0, wrong: 0, missed: 0 })
  })
})

describe('a word printed as one and recited as two', () => {
  // "إل ياسين" is one printed word, the last of its ayah.
  const joined = reciteIndex(searchJson as SearchText, layout).words({ surah: 37, ayah: 130 }, { surah: 37, ayah: 130 })
  const of = (heard: string[]) => outcomesOf(joined, gradeRecital(joined.map(word => word.token), heard), new Set())

  test('is not right until both are heard', () => {
    expect(of(['سلام', 'علي', 'ال']).map(word => word.position)).toEqual([1, 2])
    expect(of(joined.map(word => word.token)).map(word => [word.position, word.outcome])).toEqual([
      [1, 'ok'],
      [2, 'ok'],
      [3, 'ok'],
    ])
  })
})

describe('coming to the end', () => {
  const index = reciteIndex(searchJson as SearchText, layout)
  const tokens = (surah: number, from: number, to: number) => index.words({ surah, ayah: from }, { surah, ayah: to }).map(word => word.token)

  const after = (text: string[], ...stretches: string[][]) =>
    isComplete(recitalOf(stretches.reduce((following, one) => followStretch(following, one.join(' '), text), NOT_FOLLOWING), text))

  test('reaches the end past one missed word, but not a gap', () => {
    expect(after(expected, expected)).toBe(true)
    expect(after(expected, expected.slice(0, -1))).toBe(false)
    const at = expected.length - 4
    const without = expected.filter((_, i) => i !== at)
    expect(after(expected, without)).toBe(true)
    expect(after(expected, without.filter((_, i) => i !== at))).toBe(false)
    expect(after(expected, without, expected.slice(at))).toBe(true)
  })

  test('is not saying its words early, as in a refrain', () => {
    expect(after(tokens(55, 1, 13), [...tokens(55, 1, 10), ...tokens(55, 13, 13)])).toBe(false)
    expect(after(tokens(77, 1, 15), [...tokens(77, 1, 12), ...tokens(77, 15, 15)])).toBe(false)
    expect(after(tokens(67, 1, 12), [...tokens(67, 1, 2), ...tokens(67, 4, 12)])).toBe(false)
    expect(after(tokens(26, 60, 68), [...tokens(26, 60, 64), ...tokens(26, 67, 68)])).toBe(false)
  })

  test('a range of a few words ends as it should', () => {
    expect(isComplete(gradeRecital(tokens(112, 1, 1), tokens(112, 1, 1)))).toBe(true)
  })
})

describe('an ayah recited again', () => {
  const first = (heard: string[]) => outcomesOf(words, gradeRecital(expected, heard), new Set()).filter(word => word.ayah === 1)
  const wrong = [...expected]
  wrong[4] = 'وخلق'
  const mistakes = first(wrong).filter(word => word.outcome !== 'ok')

  test('is set right only by reaching the mistake and saying it right', () => {
    expect(afterRetry(mistakes, first(expected.slice(0, 2))).map(word => word.position)).toEqual([5])
    expect(afterRetry(mistakes, first(wrong)).map(word => word.position)).toEqual([5])
    expect(afterRetry(mistakes, first(expected))).toEqual([])
  })
})

describe('what to go over', () => {
  test('ayahs with a mistake, in order, each with its words and what was heard', () => {
    const heard = [...expected]
    heard[4] = 'وخلق'
    const issues = toGoOver(outcomesOf(words, gradeRecital(expected, heard), new Set(['67:2:1'])))
    expect(issues.map(one => one.ayah)).toEqual([1, 2])
    expect(issues[0]?.words).toEqual([{ surah: 67, ayah: 1, position: 5, outcome: 'wrong', isShown: false, heard: 'وخلق' }])
    expect(issues[1]?.words[0]?.outcome).toBe('shown')
  })

  test('a flawless recital leaves nothing', () => {
    expect(toGoOver(outcomesOf(words, gradeRecital(expected, expected), new Set()))).toEqual([])
  })

  test('each word has the text the Mushaf prints', () => {
    expect(printedWords(layout).get('67:1:1')).toBe('تَبَٰرَكَ')
  })
})

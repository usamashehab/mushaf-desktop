// Reciting from memory: what the reciter should say, from the standard spelling the
// speech model writes in, and how what was heard compares, word by word.

import { foldArabic } from './text.ts'
import type { AyahRef, PackLayout, SearchText } from './types.ts'

/** A word to recite: where the Mushaf prints it, and the token it is matched by. */
export interface ReciteWord {
  surah: number
  ayah: number
  /** Its position in the ayah as the Mushaf prints it, from 1. */
  position: number
  token: string
}

/** How a word was recited. */
/** Right; heard as a word the model was not sure of; heard as another word; not heard. */
export type WordGrade = 'ok' | 'unclear' | 'wrong' | 'missed'

export interface Recital {
  /** For each expected word: how it was recited, or undefined if not reached yet. */
  grades: (WordGrade | undefined)[]
  /** What was heard in a word's place, where it was not the word as written. */
  heardAs: (string | undefined)[]
  /** How many expected words the reciter has reached. */
  reached: number
  /** Words heard that are in no place of the text. */
  extra: number
  /**
   * Words heard in no place of the text that the model was sure of, run by run, each
   * before the expected word `at`: another ayah recited in place of the next, say. Not a
   * phrase said again.
   */
  extras: { at: number; words: string[] }[]
  /** Where words were heard that are in no place of the text and the model was not sure of: the expected word each came before. */
  garbled?: number[]
  /** The word the recital waits at: missed, or said wrong, and not yet said since. */
  heldAt?: number | undefined
  /** How many expected words are in sight: those reached, or heard further on and not graded yet. */
  inSight?: number
  /** Of those reached and not graded yet, the ones heard right since, twice over: in sight too. */
  heardSince?: ReadonlySet<number>
}

// The vocative written apart in the standard spelling and joined in the Mushaf's:
// "يا أيها" is "يَٰٓأَيُّهَا", "ها أنتم" is "هَٰٓأَنتُمۡ".
const VOCATIVES = new Set(['يا', 'ها', 'ويا', 'فيا'])

const ISTIADHA = ['اعوذ', 'بالله', 'من', 'الشيطان', 'الرجيم']
// How many words in, at most, an isti'adha ends.
const NEAR_START = 8
const IN_ISTIADHA = new Set([...ISTIADHA, 'السميع', 'العليم'])
const BASMALA = ['بسم', 'الله', 'الرحمن', 'الرحيم']
const SADAQA = ['صدق', 'الله', 'العظيم']

/** A word for matching: no marks, one alef form, hamza seats read as their letters. */
export const reciteFold = (word: string) =>
  foldArabic(word)
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^ء-ي]/g, '')
    .replace(/ا{2,}/g, 'ا')

// After a word heard, that the model was not sure of it.
const UNSURE = '؟'

/** A token without its mark of a word the model was not sure of. */
const plain = (token: string) => (token.endsWith(UNSURE) ? token.slice(0, -1) : token)
const isUnsure = (token: string) => token.endsWith(UNSURE)

/**
 * Text, as typed or heard, to the tokens it is matched by, the vocative joined to its
 * word. A word heard with "؟" after it, that the model was not sure of, keeps the mark.
 */
export function reciteTokens(text: string): string[] {
  const words = text
    .split(/\s+/)
    .map(word => ({ word: reciteFold(word), isUnsure: word.endsWith(UNSURE) }))
    .filter(({ word }) => word)
  const tokens: string[] = []
  for (let i = 0; i < words.length; i++) {
    const { word, isUnsure } = words[i] as { word: string; isUnsure: boolean }
    const next = words[i + 1]
    if (VOCATIVES.has(word) && next !== undefined) {
      const token = reciteFold(word + next.word)
      tokens.push(isUnsure || next.isUnsure ? token + UNSURE : token)
      i++
    } else {
      tokens.push(isUnsure ? word + UNSURE : word)
    }
  }

  return tokens
}

/** The letters that carry a word, the same in either spelling: no long vowels or hamza. */
const skeleton = (word: string) => reciteFold(word).replace(/[اويىءأإآٱ]/g, '')

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min((row[j] as number) + 1, (next[j - 1] as number) + 1, (row[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }

  return row[b.length] as number
}

/**
 * Which word of the Mushaf each word of the standard spelling is, by position from 1.
 * The standard spelling writes a few of the Mushaf's words as two or three ("يا أيها",
 * "يا ابن أم", "إل ياسين"); those share one position. The split chosen is the one whose
 * words best match the Mushaf's.
 */
export function positionsOf(standard: string[], mushaf: string[]): number[] {
  const n = standard.length
  const m = mushaf.length
  if (n === m) {
    return standard.map((_, i) => i + 1)
  }
  if (n < m || m === 0) {
    return standard.map((_, i) => Math.min(i + 1, Math.max(m, 1)))
  }
  const spare = n - m
  // best[j][s]: least cost with j Mushaf words matched using j + s standard ones.
  const best = Array.from({ length: m + 1 }, () => new Array<number>(spare + 1).fill(Infinity))
  const size = Array.from({ length: m + 1 }, () => new Array<number>(spare + 1).fill(0))
  ;(best[0] as number[])[0] = 0
  for (let j = 0; j < m; j++) {
    for (let s = 0; s <= spare; s++) {
      const here = (best[j] as number[])[s] as number
      if (here === Infinity) {
        continue
      }
      const from = j + s
      for (let take = 1; s + take - 1 <= spare; take++) {
        const cost = here + editDistance(skeleton(standard.slice(from, from + take).join('')), skeleton(mushaf[j] as string))
        const to = s + take - 1
        if (cost < ((best[j + 1] as number[])[to] as number)) {
          ;(best[j + 1] as number[])[to] = cost
          ;(size[j + 1] as number[])[to] = take
        }
      }
    }
  }
  const positions = new Array<number>(n)
  let s = spare
  for (let j = m; j > 0; j--) {
    const take = (size[j] as number[])[s] as number
    const from = j - 1 + s - (take - 1)
    for (let k = 0; k < take; k++) {
      positions[from + k] = j
    }
    s -= take - 1
  }

  return positions
}

/** Words to recite, by ayah, from the standard text and the Mushaf's page layout. */
export function reciteIndex(searchText: SearchText, layout: PackLayout) {
  const order = new Map<string, number>()
  searchText.ayahs.forEach(([surah, ayah], i) => order.set(`${surah}:${ayah}`, i))
  let mushafWords: Map<string, string[]> | undefined
  const mushafOf = (key: string) => {
    if (!mushafWords) {
      mushafWords = new Map()
      for (const page of layout.pages) {
        for (const line of page.lines) {
          if (line.t === 'ayah') {
            for (const [surah, ayah, , , text, kind] of line.w) {
              if (kind === 0) {
                const at = `${surah}:${ayah}`
                const list = mushafWords.get(at) ?? []
                list.push(text)
                mushafWords.set(at, list)
              }
            }
          }
        }
      }
    }

    return mushafWords.get(key) ?? []
  }
  const cache = new Map<string, ReciteWord[]>()
  const wordsOf = (index: number): ReciteWord[] => {
    const [surah, ayah, , text] = searchText.ayahs[index] as SearchText['ayahs'][number]
    const key = `${surah}:${ayah}`
    const cached = cache.get(key)
    if (cached) {
      return cached
    }
    const standard = text.split(/\s+/).filter(word => reciteFold(word))
    const positions = positionsOf(standard, mushafOf(key))
    const words: ReciteWord[] = []
    for (let i = 0; i < standard.length; i++) {
      const word = reciteFold(standard[i] as string)
      const next = standard[i + 1]
      const position = positions[i] as number
      if (VOCATIVES.has(word) && next !== undefined) {
        words.push({ surah, ayah, position, token: reciteFold(word + reciteFold(next)) })
        i++
      } else {
        words.push({ surah, ayah, position, token: word })
      }
    }
    cache.set(key, words)

    return words
  }

  return {
    /** The words from one ayah to another, both included, in order. */
    words(from: AyahRef, to: AyahRef): ReciteWord[] {
      const start = order.get(`${from.surah}:${from.ayah}`)
      const end = order.get(`${to.surah}:${to.ayah}`)
      if (start === undefined || end === undefined || end < start) {
        return []
      }
      const words: ReciteWord[] = []
      for (let i = start; i <= end; i++) {
        words.push(...wordsOf(i))
      }

      return words
    },
    /** What comes after an ayah, as a reciter goes on to it: 60 words or more, a basmala before each surah. */
    after({ surah, ayah }: AyahRef): string[] {
      const tokens: string[] = []
      const last = order.get(`${surah}:${ayah}`) ?? Infinity
      for (let i = last + 1; i < searchText.ayahs.length && tokens.length < 60; i++) {
        const [surah, ayah] = searchText.ayahs[i] as SearchText['ayahs'][number]
        tokens.push(...(ayah === 1 && surah !== 9 ? BASMALA : []), ...wordsOf(i).map(word => word.token))
      }

      return tokens
    },
  }
}

const startsWith = (tokens: string[], phrase: string[], at = 0) => phrase.every((word, i) => plain(tokens[at + i] ?? '') === word)

/**
 * Where what follows the isti'adha begins: 0 with none. The model can drop its first words,
 * or write one twice; and some say "السميع العليم" in it. The text may have its words too
 * ("فاستعذ بالله من الشيطان الرجيم"): where it has them soon, only the whole of it counts.
 */
function afterIstiadha(heard: string[], expected: string[], skipped: number): number {
  if (startsWith(heard, ISTIADHA)) {
    return ISTIADHA.length
  }
  const end = ISTIADHA.slice(-2)
  const at = heard.slice(0, NEAR_START).findIndex((_, i) => startsWith(heard, end, i))
  const isText = () => expected.slice(0, skipped + 2 * NEAR_START).some((_, i) => startsWith(expected, end, i))

  return at >= 0 && heard.slice(0, at).every(word => IN_ISTIADHA.has(plain(word))) && !isText() ? at + end.length : misheardIstiadha(heard, expected, skipped)
}

/**
 * The same, of one with its first word or its last misheard: "بعروف؟ الله من الشيطان الحكيم".
 * Said before the recital, it is not another text said in its place.
 */
function misheardIstiadha(heard: string[], expected: string[], skipped: number): number {
  const [from, satan] = ISTIADHA.slice(2, 4) as [string, string]
  const at = heard.slice(0, NEAR_START).findIndex((_, i) => startsWith(heard, [from, satan], i))
  const before = heard.slice(0, Math.max(at, 0))
  const others = before.filter(word => !IN_ISTIADHA.has(plain(word)) && plain(word) !== 'الله')
  const isOne = before.some(word => ['الله', 'بالله'].includes(plain(word))) && others.length <= 1 && others.every(isUnsure)
  if (at < 0 || !isOne || expected.slice(0, skipped + 2 * NEAR_START).includes(satan)) {
    return 0
  }
  const next = plain(heard[at + 2] ?? '')
  const isBegun = next === '' || next === BASMALA[0] || next === expected[0] || next === expected[skipped]

  return at + (isBegun ? 2 : 3)
}

/** How many words from one on are the basmala, though its first was misheard or not heard. */
function basmalaAt(heard: string[], expected: string[], skipped: number, at: number): number {
  if (startsWith(heard, BASMALA, at)) {
    return startsWith(expected, BASMALA) || startsWith(expected, BASMALA, skipped) ? 0 : BASMALA.length
  }
  const rest = BASMALA.slice(1)
  if (expected.slice(0, skipped + 2 * NEAR_START).some((_, i) => startsWith(expected, rest.slice(1), i))) {
    return 0
  }

  return startsWith(heard, rest, at) ? rest.length : isUnsure(heard[at] ?? '') && startsWith(heard, rest, at + 1) ? BASMALA.length : 0
}

/**
 * What was heard, without what is said around a recitation: the isti'adha and the
 * basmala before it (unless the text begins with the basmala, or does after `skipped` words
 * the reciter need not say), "صدق الله العظيم" after.
 */
export function withoutFormulas(heard: string[], expected: string[], skipped = 0): string[] {
  const said = afterIstiadha(heard, expected, skipped)
  const start = said + basmalaAt(heard, expected, skipped, said)
  const end = heard.length - SADAQA.length >= start && startsWith(heard, SADAQA, heard.length - SADAQA.length) ? heard.length - SADAQA.length : heard.length

  return heard.slice(start, end)
}

/**
 * A word as it is heard when said fast: its first letter, then its letters without the
 * long vowels or hamza, which a quick reciter shortens and the model then leaves out
 * ("الرحيم" heard as "الرحم", "الدين" as "الدن"). The first letter stays: "وهو" and "هو"
 * are not the same word.
 */
const loose = (token: string) => token.slice(0, 1) + token.slice(1).replace(/[اويىءأإآٱ]/g, '')

/** Whether a word heard is one expected, said fast; not for short words ("قال", "قل"). */
const isNear = (heard: string, expected: string) => {
  const word = loose(heard)

  return word.length >= 3 && word === loose(expected)
}

/**
 * Whether what was heard is the text with nothing in it changed or added, only letters
 * left out: said fast. "المالك" is not "الملك" said fast.
 */
function isShortened(heard: string, expected: string): boolean {
  let at = 0
  for (const letter of asSounded(heard)) {
    at = asSounded(expected).indexOf(letter, at) + 1
    if (at === 0) {
      return false
    }
  }

  return true
}

/** Letters as sounded: a long "a" however it is written. */
const asSounded = (letters: string) => letters.replaceAll('ى', 'ا')

/** Whether words heard are the text's, letter for letter, wherever the model parted them. */
const isSameLetters = (heard: string[], expected: string[]) => asSounded(heard.join('')) === asSounded(expected.join(''))

/** Whether one is the other with a word or more left out: words left out, not run together. */
const isWithout = (fewer: string[], more: string[]) => {
  let at = 0

  return fewer.length < more.length && fewer.every(word => (at = more.indexOf(word, at) + 1) > 0)
}

// What each step of an alignment costs: a word heard as it is written, heard as it is
// when said fast, words heard run together or split differently (two as one, one as
// two, "الدنيا كنعبد" for "الدين إياك نعبد"), a word missed, and a word extra or heard
// in place of another. Those cost more than a word missed: a reciter who starts at
// "الحمد" has left out the basmala, not said "رب العالمين" in its place.
const SAME = 0
const NEAR = 1
const REGROUPED = 1
const MISSED = 2
// Each word after the first of words left out in a row: an ayah left out is one mistake
// in the reciter's memory, not as many as it has words, and is so followed past.
const MISSED_MORE = 1
const OTHER = 3
// A word the model was not sure of, heard otherwise: as likely its mishearing as the
// reciter's mistake. Unclear, not wrong; never right.
const UNCLEAR = 2
// The most words on either side of a regrouping.
const GROUP = 3

/**
 * Words said together, loosely: each after the first loses a first letter that is not
 * heard where it meets the word before (the alif of "إياك", the hamza, the ي of
 * "يوم"), but keeps any other ("و", "ف", "ت": a mistake when left off or changed); and
 * a letter where two words meet is one ("العالمين" heard as "العالم من").
 */
const together = (words: string[]) =>
  words
    .map((word, i) => (i === 0 ? loose(word) : loose(word).replace(/^[اأإآٱءيى]/, '')))
    .join('')
    .replace(/(.)\1+/g, '$1')

/** Each word said together with the up to `GROUP - 1` before it: [i][size - 1]. */
const groups = (tokens: string[]) =>
  tokens.map((_, i) =>
    Array.from({ length: GROUP }, (_, k) => {
      if (i - k < 0) {
        return undefined
      }
      const joined = together(tokens.slice(i - k, i + 1))

      return joined.length >= 3 ? joined : undefined
    }),
  )

/**
 * How what was heard compares with what should have been, word by word: the closest
 * alignment of the two, the text read from its start to wherever the reciter has got to.
 * A word heard in place of another is wrong; one skipped is missed. Right is only what was
 * heard letter for letter, wherever the model parted the words, and that it was sure of.
 * A word heard as it sounds said fast, or words run together with a letter lost, may be
 * the model's mishearing or the reciter's slip: unclear. Where it is a tie, a last word
 * heard counts as extra rather than as a mistake, until what follows settles it.
 */
export function gradeRecital(expected: string[], heard: string[]): Recital {
  const { tail: _, ...recital } = grade(expected, heard)

  return recital
}

/** Whether a word may be left unsaid: one shown to the reciter, who need not say it to go on. */
export type IsFree = (index: number) => boolean
const NONE_FREE: IsFree = () => false

/** The same, with the words heard after the last that has a place in the text. */
function grade(expected: string[], heard: string[], isFree: IsFree = NONE_FREE): Recital & { tail: string[] } {
  const { places, ...recital } = align(expected, heard, false, isFree)
  const tail = heard.slice(places.findLastIndex(place => place >= 0) + 1)
  const graded = saidElsewhere(expected, recital)
  const grades = [...graded.grades]
  const heardAs = [...graded.heardAs]
  let { extras, extra } = graded
  // Words said that both begin what was left out and come after it are its first ones: of two
  // ayahs that begin "الذي خلق", with the first left out from there on, it is what follows that was missed.
  for (let j = 0; j < graded.reached; j++) {
    if (grades[j] !== 'missed') {
      continue
    }
    let next = j
    while (grades[next] === 'missed') {
      next++
    }
    // Not those shown to the reciter: passed over, they were not said.
    if (grades[next] === 'ok' && expected[next] === expected[j] && !isFree(j)) {
      grades[j] = 'ok'
      grades[next] = 'missed'
    } else {
      j = next
    }
  }
  grades.forEach((grade, j) => {
    const said = heardAs[j]
    if (grade !== 'wrong' || said === undefined) {
      return
    }
    const word = expected[j] as string
    // Or heard as two words, the first not in the text: "ما كفن" for "ماكثين".
    const before = extras.find(run => run.at === j)?.words.at(-1)
    if (isSlight(plain(said), word)) {
      grades[j] = 'unclear'
    } else if (before !== undefined && isSlight(before + plain(said), word)) {
      grades[j] = 'unclear'
      heardAs[j] = `${before} ${said}`
      extras = extras.flatMap(run => (run.at !== j ? [run] : run.words.length > 1 ? [{ ...run, words: run.words.slice(0, -1) }] : []))
      extra--
    }
  })

  return { ...graded, grades, heardAs, extras, extra, tail }
}

// How alike a word heard must sound to the text's, at the least, to be as likely the
// model's mishearing as the reciter's slip.
const SLIGHT = 0.5

/**
 * A word heard a little otherwise than the text's: much alike in sound ("سمع" for
 * "سمعهم", "بالليل" for "بالله"), cut short at its end ("في" for "فيه"), or but for a
 * "و" or "ف" before it ("ما" for "وما"). The model, at a reciter's pace, hears many such;
 * the reciter says some. Not clear, so not called a mistake; never right.
 */
const isSlight = (heard: string, expected: string) =>
  heard.replace(/^[وف]/, '') === expected.replace(/^[وف]/, '') || isCutShort(heard, expected) || soundsLike(heard, expected) >= SLIGHT

/** A word heard without its last letter or two, said fast: "في" for "فيه", "المفسد" for "المفسدون". */
const isCutShort = (heard: string, expected: string) =>
  heard.length >= 2 && expected.length - heard.length <= 2 && expected.length > heard.length && expected.startsWith(heard)

/** How alike two words sound, from 0 to 1: the share of their letter pairs they have in common. */
function soundsLike(a: string, b: string): number {
  const pairs = (word: string) => {
    const padded = ` ${loose(word)} `

    return Array.from({ length: padded.length - 1 }, (_, k) => padded.slice(k, k + 2))
  }
  const [mine, theirs] = [pairs(a), pairs(b)]
  const left = [...theirs]
  let shared = 0
  for (const pair of mine) {
    const k = left.indexOf(pair)
    if (k >= 0) {
      shared++
      left.splice(k, 1)
    }
  }

  return (2 * shared) / (mine.length + theirs.length)
}

// How alike, on average, words heard in place of the text's must sound to be its mishearings.
const SOUNDS_LIKE = 0.3

/**
 * Words not as written, in a row, where three words or more were heard that are other
 * words (in their place, or not in the text at all between them), are not slips in them:
 * another text was said in their place, another ayah say. What was heard goes with the
 * words heard that are not in the text, and the text's words are missed, if the reciter
 * has gone on past them, or not reached yet, if not; not shown as heard wrong.
 */
function saidElsewhere(expected: string[], recital: Recital): Recital {
  const grades = [...recital.grades]
  let heardAs = [...recital.heardAs]
  let extras = [...recital.extras]
  let reached = recital.reached
  let j = 0
  while (j < reached) {
    if (grades[j] === 'ok') {
      j++
      continue
    }
    let end = j
    while (end < reached && grades[end] !== 'ok') {
      end++
    }
    const words: string[] = []
    for (let k = j; k <= end; k++) {
      words.push(...extras.filter(run => run.at === k).flatMap(run => run.words))
      const said = k < end ? heardAs[k] : undefined
      if (said !== undefined) {
        words.push(said)
      }
    }
    // Heard in their place sounding like them, they are the model's mishearings of the
    // text's words, not another text.
    const pairs = grades.slice(j, end).flatMap((_, k) => {
      const said = heardAs[j + k]

      return said === undefined ? [] : [soundsLike(said, expected[j + k] as string)]
    })
    const isMisheard = pairs.length >= 2 && pairs.reduce((sum, like) => sum + like, 0) / pairs.length >= SOUNDS_LIKE
    if (words.length >= 3 && !isMisheard) {
      const isAhead = end === reached
      extras = [...extras.filter(run => run.at < j || run.at > end), { at: j, words }]
      for (let k = j; k < end; k++) {
        grades[k] = isAhead ? undefined : 'missed'
      }
      heardAs = heardAs.map((said, k) => (k >= j && k < end ? undefined : said))
      if (isAhead) {
        reached = j
      }
    }
    j = end
  }
  extras.sort((a, b) => a.at - b.at)

  return { ...recital, grades, heardAs, reached, extras }
}

/**
 * The closest alignment of what was heard with what should have been: the recital, and
 * for each word heard, the expected word it was heard as (-1 for an extra). Free to
 * start, the heard may begin anywhere in the expected, the words before it not missed.
 */
function align(expected: string[], heard: string[], isFreeStart: boolean, isFree: IsFree = NONE_FREE): Aligned {
  const { places, extras, ...rest } = isFreeStart ? alignWhole(expected, heard, true, isFree) : alignInParts(expected, heard, isFree)

  // A phrase said again is a reciter going back to take a run at it, not another text:
  // most of it is one stretch of the text, in order, heard right or near, in the words
  // before where it was heard or those it was heard in place of; or most of it is such
  // stretches, an ayah begun again and again.
  const said = extras.flatMap(run => {
    const { at, words } = run
    const near = expected.slice(Math.max(0, at - Math.max(20, words.length + 10)), at + words.length + 3)
    const alike = inStretch(words, near)
    // One word the two have in common, of several, is no phrase: "الله" is in many an ayah.
    const isRepeat = (alike >= Math.min(2, words.length) && alike * 2 >= words.length) || inPieces(words, near) * 10 >= words.length * 7
    if (!isRepeat) {
      return [run]
    }
    // Words of it that are none of those there, nor one of them said fast, are not the phrase's:
    // "قل أعوذ برب الناس" for "قل أعوذ برب الفلق". However alike they sound: "أنا" is not "أنتم".
    const isOther = words.map(word => !near.some(token => isAlike(word, token) || (isShortened(word, token) && soundsLike(word, token) >= SOUNDS_LIKE)))

    return words.flatMap((_, i) => {
      if (!isOther[i] || isOther[i - 1]) {
        return []
      }
      const end = isOther.indexOf(false, i)

      return [{ at, words: words.slice(i, end < 0 ? undefined : end) }]
    })
  })

  return { ...rest, places, extras: said }
}

type Aligned = Recital & { places: number[] }

// A long recital is aligned a part at a time: comparing all of a surah with all that was
// heard of it, at every word, would take longer than the word does to say.
const PART = 150
// A part ends where this many words in a row were heard as written: nothing said later
// changes where those belong. Not among its last words, which what follows may place.
const ANCHOR = 6
const UNSETTLED = 40

/** The parts of a recital that are settled, each with all before it, as last aligned against a text. */
const settledParts = new WeakMap<string[], { heard: string[]; from: number; to: number; aligned: Aligned }[]>()

/** The same alignment as of the whole, near enough, in a time that does not grow with it. */
function alignInParts(expected: string[], heard: string[], isFree: IsFree): Aligned {
  const parts = settledParts.get(expected) ?? []
  let from = 0
  let to = 0
  let used = 0
  for (const part of parts) {
    if (heard.length - from <= PART || !part.heard.every((word, i) => word === heard[from + i])) {
      break
    }
    from += part.heard.length
    to += part.to
    used++
  }
  parts.length = used
  let size = PART
  const alignRest = (some: string[]) => {
    const start = to
    // As far as the words heard can reach in all, less what they have reached: words shown are no way to go.
    const most = heard.length * 2 + 60 - expected.slice(0, start).filter((_, i) => !isFree(i)).length

    return alignReaching(expected.slice(start), some, most, i => isFree(start + i))
  }
  while (heard.length - from > size) {
    const some = heard.slice(from, from + size)
    const aligned = alignRest(some)
    const end = anchorIn(aligned.places, some, expected, to)
    if (end === undefined) {
      size *= 2
      continue
    }
    const place = (aligned.places[end - 1] as number) + 1
    parts.push({
      heard: some.slice(0, end),
      from: to,
      to: place,
      aligned: {
        ...aligned,
        grades: aligned.grades.slice(0, place),
        heardAs: aligned.heardAs.slice(0, place),
        places: aligned.places.slice(0, end),
        extras: aligned.extras.filter(run => run.at < place),
        garbled: aligned.garbled?.filter(at => at < place) ?? [],
        extra: aligned.places.slice(0, end).filter(one => one < 0).length,
      },
    })
    from += end
    to += place
    size = PART
  }
  settledParts.set(expected, parts)
  const last = alignRest(heard.slice(from))
  if (parts.length === 0) {
    return last
  }
  const all = [...parts, { from: to, aligned: last }]

  return {
    grades: all.flatMap(part => part.aligned.grades),
    heardAs: all.flatMap(part => part.aligned.heardAs),
    reached: to + last.reached,
    extra: all.reduce((sum, part) => sum + part.aligned.extra, 0),
    extras: all.flatMap(part => part.aligned.extras.map(run => ({ ...run, at: part.from + run.at }))),
    garbled: all.flatMap(part => part.aligned.garbled?.map(at => part.from + at) ?? []),
    places: all.flatMap(part => part.aligned.places.map(place => (place < 0 ? place : part.from + place))),
  }
}

/**
 * An alignment that looks no further on in the text than it needs to: further, up to
 * `most`, only if the words heard fit so ill here that they may be from beyond.
 */
function alignReaching(expected: string[], heard: string[], most: number, isFree: IsFree): Aligned {
  for (let reach = heard.length * 2 + 60; ; reach *= 2) {
    const aligned = alignWhole(expected, heard, false, isFree, reach)
    // Getting past `reach` leaves out at least this many words, which costs as much.
    if (aligned.cost <= reach - heard.length * 2 || reach >= Math.min(most, expected.length)) {
      return aligned
    }
  }
}

/** Where the last words in a row heard as written end, of those that nothing later can place otherwise. */
function anchorIn(places: number[], heard: string[], expected: string[], from: number): number | undefined {
  let run = 0
  let end: number | undefined
  for (let i = 0; i < heard.length - UNSETTLED; i++) {
    const place = places[i] as number
    const isAsWritten = place >= 0 && heard[i] === expected[from + place]
    run = isAsWritten ? (run > 0 && place === (places[i - 1] as number) + 1 ? run + 1 : 1) : 0
    if (run >= ANCHOR) {
      end = i + 1
    }
  }

  return end
}

/**
 * The closest alignment, no further on in the text than `reach` words. Words the reciter
 * need not say cost nothing to leave out, and are none of those: they may stand between
 * what was said last and what comes next, a whole ayah of them.
 */
function alignWhole(
  expected: string[],
  marked: string[],
  isFreeStart: boolean,
  isFree: IsFree,
  reach = marked.length * 2 + 60,
): Aligned & { cost: number } {
  const heard = marked.map(plain)
  const n = heard.length
  // The reciter can't be further on than this, unless they skipped more than a few ayahs.
  let m = 0
  for (let paid = 0; m < expected.length && (paid < reach || isFree(m)); m++) {
    paid += isFree(m) ? 0 : 1
  }
  const free = Array.from({ length: m }, (_, j) => isFree(j))
  const width = m + 1
  const cost = new Uint32Array((n + 1) * width)
  const at = (i: number, j: number) => cost[i * width + j] as number
  // The same, for alignments that end leaving out the word at j.
  const gap = new Uint32Array((n + 1) * width)
  const gapAt = (i: number, j: number) => gap[i * width + j] as number
  const NO_GAP = 0xffffffff
  const leftOut = (i: number, j: number) => {
    const goingOn = j > 1 ? gapAt(i, j - 1) : NO_GAP

    return free[j - 1] ? goingOn : Math.min(at(i, j - 1) + MISSED, goingOn + MISSED_MORE)
  }
  const step = (i: number, j: number) => {
    const said = heard[i - 1] as string
    const word = expected[j - 1] as string

    // A word the model was not sure of, heard otherwise, is its mishearing as likely as
    // the reciter's mistake: not counted one.
    return said === word ? SAME : isNear(said, word) ? NEAR : isUnsure(marked[i - 1] as string) ? UNCLEAR : OTHER
  }
  const heardGroups = groups(heard)
  const expectedGroups = groups(expected.slice(0, m))
  // Whether the `k` words heard up to i are the `l` expected up to j, grouped otherwise.
  const regrouped = (i: number, j: number, k: number, l: number) => {
    const said = heardGroups[i - 1]?.[k - 1]
    if (said === undefined || said !== expectedGroups[j - 1]?.[l - 1]) {
      return false
    }
    const [mine, theirs] = [heard.slice(i - k, i), expected.slice(j - l, j)]

    return !isWithout(mine, theirs) && !isWithout(theirs, mine)
  }
  for (let j = 0; j <= m; j++) {
    gap[j] = j === 0 ? NO_GAP : isFreeStart ? 0 : leftOut(0, j)
    cost[j] = j === 0 || isFreeStart ? 0 : Math.min(gapAt(0, j), free[j - 1] ? at(0, j - 1) : NO_GAP)
  }
  for (let i = 1; i <= n; i++) {
    cost[i * width] = i * OTHER
    gap[i * width] = NO_GAP
    for (let j = 1; j <= m; j++) {
      gap[i * width + j] = leftOut(i, j)
      let best = Math.min(at(i - 1, j - 1) + step(i, j), at(i - 1, j) + OTHER, gapAt(i, j), free[j - 1] ? at(i, j - 1) : NO_GAP)
      for (let k = 1; k <= Math.min(GROUP, i); k++) {
        for (let l = 1; l <= Math.min(GROUP, j); l++) {
          if (k + l > 2 && regrouped(i, j, k, l)) {
            best = Math.min(best, at(i - k, j - l) + REGROUPED)
          }
        }
      }
      cost[i * width + j] = best
    }
  }
  let reached = 0
  for (let j = 1; j <= m; j++) {
    if (at(n, j) < at(n, reached)) {
      reached = j
    }
  }
  const grades = new Array<WordGrade | undefined>(expected.length).fill(undefined)
  const heardAs = new Array<string | undefined>(expected.length).fill(undefined)
  const places = new Array<number>(n).fill(-1)
  const extras: { at: number; words: string[] }[] = []
  const garbled: number[] = []
  let extra = 0
  let i = n
  let j = reached
  // The regrouping that reaches (i, j), if one does.
  const regrouping = (i: number, j: number) => {
    for (let k = 1; k <= Math.min(GROUP, i); k++) {
      for (let l = 1; l <= Math.min(GROUP, j); l++) {
        if (k + l > 2 && regrouped(i, j, k, l) && at(i, j) === at(i - k, j - l) + REGROUPED) {
          return [k, l] as const
        }
      }
    }

    return undefined
  }
  // Whether the alignment being traced back is in words left out, and so goes on leaving out.
  let isLeavingOut = false
  while (i > 0 || (j > 0 && !isFreeStart)) {
    if (isLeavingOut || (i === 0 && j > 0)) {
      grades[j - 1] = 'missed'
      isLeavingOut =
        i === 0 || (j > 1 && (free[j - 1] === true || (gapAt(i, j) === gapAt(i, j - 1) + MISSED_MORE && gapAt(i, j) !== at(i, j - 1) + MISSED)))
      j--
      continue
    }
    const here = at(i, j)
    const group = i > 0 && j > 0 ? regrouping(i, j) : undefined
    if (i > 0 && j > 0 && here === at(i - 1, j - 1) + step(i, j)) {
      const cost = step(i, j)
      const said = heard[i - 1] as string
      const isRight = !isUnsure(marked[i - 1] as string) && isSameLetters([said], [expected[j - 1] as string])
      grades[j - 1] = isRight ? 'ok' : cost === OTHER ? 'wrong' : 'unclear'
      heardAs[j - 1] = cost === SAME ? undefined : said
      places[i - 1] = j - 1
      i--
      j--
    } else if (group) {
      const [k, l] = group
      const said = heard.slice(i - k, i)
      const isRight = !marked.slice(i - k, i).some(isUnsure) && isSameLetters(said, expected.slice(j - l, j))
      for (let x = 1; x <= l; x++) {
        grades[j - x] = isRight ? 'ok' : 'unclear'
        heardAs[j - x] = isRight ? undefined : said.join(' ')
      }
      for (let x = 1; x <= k; x++) {
        places[i - x] = j - 1
      }
      i -= k
      j -= l
    } else if (j > 0 && free[j - 1] && here === at(i, j - 1)) {
      grades[j - 1] = 'missed'
      j--
    } else if (j > 0 && here === gapAt(i, j)) {
      isLeavingOut = true
    } else {
      extra++
      if (isUnsure(marked[i - 1] as string)) {
        garbled.push(j)
      } else {
        const run = extras[0]
        if (run && run.at === j && run.words.length > 0) {
          run.words.unshift(heard[i - 1] as string)
        } else {
          extras.unshift({ at: j, words: [heard[i - 1] as string] })
        }
      }
      i--
    }
  }

  return { grades, heardAs, reached, extra, extras, garbled, places, cost: at(n, reached) }
}

/**
 * Two words alike enough, for telling a phrase said again: heard as written or near, or
 * one heard without the last letter or two of the other ("سمعه" for "سمعهم"). Not one
 * without a first letter: "الذين" is not "والذين".
 */
function isAlike(a: string, b: string): boolean {
  if (a === b || isNear(a, b)) {
    return true
  }
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]

  return short.length >= 3 && long.length - short.length <= 2 && long.startsWith(short)
}

/**
 * How many of `words` are in stretches of `text`, one after another, each of two words
 * or more in the same order, alike words alike: a phrase begun again, and again. Within
 * a stretch, a word or two of the text may be left out, and one word heard otherwise.
 */
function inPieces(words: string[], text: string[]): number {
  let total = 0
  let from = 0
  while (from < words.length) {
    let best = 0
    let used = 1
    for (let start = 0; start < text.length; start++) {
      let at = start
      let count = 0
      let misses = 0
      let j = from
      let end = from
      while (j < words.length && misses < 2) {
        let k = at
        while (k < Math.min(text.length, at + 3) && !isAlike(words[j] as string, text[k] as string)) {
          k++
        }
        if (k < Math.min(text.length, at + 3) && (count > 0 || k === start)) {
          count++
          misses = 0
          at = k + 1
          end = j + 1
        } else if (count === 0) {
          break
        } else {
          misses++
        }
        j++
      }
      if (count > best) {
        best = count
        used = end - from
      }
    }
    if (best >= 2) {
      total += best
      from += used
    } else {
      from++
    }
  }

  return total
}

/**
 * How many of `words` are in one stretch of `text` no longer than they are and a few
 * words more, in the same order, alike words alike.
 */
function inStretch(words: string[], text: string[]): number {
  let most = 0
  for (let start = 0; start < text.length; start++) {
    const end = Math.min(text.length, start + words.length + 3)
    let at = start
    let count = 0
    for (const word of words) {
      let k = at
      while (k < end && !isAlike(word, text[k] as string)) {
        k++
      }
      if (k < end) {
        count++
        at = k + 1
      }
    }
    most = Math.max(most, count)
  }

  return most
}

// What the model writes for noise, a fan or a hum, when there is no one reciting.
const NOISE = new Set(['والمومنين'])

/**
 * Whether a stretch heard is the model's word for noise, not the reciter: all it holds
 * is that word, and it is not one of the words to recite.
 */
export const isNoise = (heard: string[], expected: string[]) =>
  heard.length > 0 && heard.every(word => NOISE.has(plain(word)) && !expected.includes(plain(word)))

/**
 * Counts of a recital's words, by grade, of the words heard that are not in it, and of
 * the runs of them: another ayah said in place of one, say.
 */
export function tally(recital: Recital) {
  let ok = 0
  let unclear = 0
  let wrong = 0
  let missed = 0
  for (const grade of recital.grades) {
    if (grade === 'ok') {
      ok++
    } else if (grade === 'unclear') {
      unclear++
    } else if (grade === 'wrong') {
      wrong++
    } else if (grade === 'missed') {
      missed++
    }
  }
  const runs = notInText(recital)
  const extra = runs.reduce((count, run) => count + run.words.length, 0)

  // Another text said in place of the text's is one mistake, however long it was.
  return { ok, unclear, wrong, missed, extra, strays: runs.length }
}

/**
 * The words heard that are in no place of the text, as the reciter should hear of them:
 * runs of two words or more. Another ayah said in place of this one is that; one word
 * on its own is as often the model's, or one last word that what comes next will place,
 * unless it is a whole ayah.
 */
export const notInText = (recital: Recital) => recital.extras.filter(run => run.words.length >= 2 || run.words.some(word => ONE_WORD_AYAHS.has(word)))

/** Two words heard, the same as far as the model's spelling goes. */
const sameHeard = (a: string, b: string | undefined) => b !== undefined && (plain(a) === plain(b) || isNear(plain(a), plain(b)))

/**
 * A stretch heard again, longer, after words of it were settled: the settled words, then
 * what the new hearing has after them. Heard again, the model can drop words it heard
 * the first time; in Al-Fatihah it jumps from the first "الرحمن الرحيم" to the second.
 * Where to go on from is where the new hearing has the last settled words, the most of
 * them it has, and of those places the one nearest where they were; with none of them,
 * where the new hearing passes them in the Mushaf's `text`.
 */
export function afterSettled(settled: string[], heard: string[], text?: TextHeard): string[] {
  if (settled.length === 0) {
    return heard
  }
  for (let n = Math.min(3, settled.length); n >= 1; n--) {
    const tail = settled.slice(-n)
    let best = -1
    for (let at = 0; at + n <= heard.length; at++) {
      const isThere = tail.every((word, k) => sameHeard(word, heard[at + k]))
      if (isThere && (best < 0 || Math.abs(at + n - settled.length) < Math.abs(best + n - settled.length))) {
        best = at
      }
    }
    if (best >= 0) {
      return [...settled, ...heard.slice(best + n)]
    }
  }
  if (text) {
    const rest = text.expected.slice(text.from)
    // The isti'adha and basmala, though it ends before its last words, and then the recital:
    // none of them is in the text.
    if ([0, 1, 2, 3].some(left => withoutFormulas([...settled, ...BASMALA.slice(BASMALA.length - left)], rest).length === 0)) {
      return [...settled, ...heard]
    }
    // Not one of them is heard again: where the heard goes on from is in the Mushaf.
    const end = align(rest, settled, true).reached
    const places = align(rest, heard, true).places
    const next = places.findIndex(place => place >= end)

    return [...settled, ...(next < 0 ? [] : heard.slice(next))]
  }

  return [...settled, ...heard.slice(settled.length)]
}

/**
 * A stretch as heard at its pause, carefully, with what it left out of its start: on a
 * longer stretch, the model can drop its first words. Those come from the words
 * `settled` before the pause, as many of them as are before the first word heard at
 * the pause in the Mushaf's `text`. The rest of the settled words were heard more
 * quickly, and the stretch may end before them: the next one has them.
 */
export function withStart(settled: string[], heard: string[], text: TextHeard): string[] {
  if (heard.length === 0) {
    return settled
  }
  // Where the heard begins in the settled words, from its first word or a word or two in:
  // where the most words in a row of it are, two at least. Those before are what it left out.
  let longest = 1
  let from: number | undefined
  for (let skip = 0; skip <= 2; skip++) {
    for (let p = skip; p < settled.length; p++) {
      let k = 0
      while (skip + k < heard.length && p + k < settled.length && sameHeard(heard[skip + k] as string, settled[p + k])) {
        k++
      }
      if (k > longest) {
        longest = k
        // Begun at a word settled before that, it left out the words between, not its start.
        const begun = skip > 0 ? settled.slice(0, p).findLastIndex(word => sameHeard(heard[0] as string, word)) : -1
        from = begun >= 0 ? begun : p - skip
      }
    }
  }
  if (from !== undefined) {
    return [...settled.slice(0, from), ...heard]
  }
  const rest = text.expected.slice(text.from)
  const first = align(rest, heard, true).places.find(place => place >= 0)
  if (first === undefined || settled.length === 0) {
    return heard
  }
  const places = align(rest, settled, true).places
  let before = 0
  places.forEach((place, i) => {
    if (place >= 0 && place < first) {
      before = i + 1
    }
  })

  return [...settled.slice(0, before), ...heard]
}

/** The text a stretch is heard against: the words to recite, from where it starts. */
export interface TextHeard {
  expected: string[]
  from: number
}

/** A stretch being heard before its pause: what is settled of it, and the last hearing. */
export interface Hearing {
  settled: string[]
  last: string[]
}

export const NO_HEARING: Hearing = { settled: [], last: [] }

/**
 * Whether a hearing goes on from where the last one ended, rather than hearing again
 * what it heard: every word of it is further on in the Mushaf. The model has dropped
 * what it heard the first time, not said it is not so.
 */
function goesOn(last: string[], heard: string[], text?: TextHeard): boolean {
  if (!text || last.length === 0 || heard.length === 0) {
    return false
  }
  const rest = text.expected.slice(text.from)
  const end = align(rest, last, true).reached
  const places = align(rest, heard, true).places.filter(place => place >= 0)

  return places.length > 0 && places.every(place => place >= end)
}

/**
 * A stretch heard once more before its pause: the words the last two hearings agree on
 * are settled, and stay, whatever the model hears of them later.
 */
export function hearAgain(hearing: Hearing, heard: string[], text?: TextHeard): Hearing {
  const now = goesOn(hearing.last, heard, text) ? [...hearing.last, ...heard] : afterSettled(hearing.settled, heard, text)
  let agreed = 0
  while (agreed < now.length && sameHeard(now[agreed] as string, hearing.last[agreed])) {
    agreed++
  }

  return { settled: agreed > hearing.settled.length ? now.slice(0, agreed) : hearing.settled, last: now }
}

/**
 * What to show of a stretch being heard: what is settled, and what the last hearing has
 * after it but its last word, which may be cut off mid-way.
 */
export const hearingSoFar = (hearing: Hearing) => hearing.last.slice(0, Math.max(hearing.settled.length, hearing.last.length - 1))

/**
 * A stretch heard after another, without what the two both heard: a window cut without
 * a pause has its last second heard again at the start of the next, and the last words
 * heard before a cut are kept with the stretch they end. The next may begin with a word
 * or two cut off at its start; it may be heard only part way into what the two share.
 */
export function afterLast(last: string[], next: string[]): string[] {
  const tail = last.slice(-8)
  let best: string[] | undefined
  let longest = 0
  for (const skip of [0, 1, 2]) {
    const least = skip === 0 || (skip === 1 && isUnsure(next[0] ?? '')) ? 1 : 2
    for (let p = 0; p < tail.length; p++) {
      let k = 0
      while (p + k < tail.length && skip + k < next.length && sameHeard(tail[p + k] as string, next[skip + k])) {
        k++
      }
      // What the two share runs to the end of the last stretch, or of the next.
      const isShared = k >= least && (p + k === tail.length || skip + k === next.length)
      if (isShared && k > longest) {
        longest = k
        best = next.slice(skip + k)
      }
    }
  }

  return best ?? next
}

/** A recital as it is followed: the stretches heard, each ended by a pause, and the one being heard. */
export interface Following {
  /** The stretches heard since the word at `from`. */
  heard: string[][]
  hearing: Hearing
  /** Whether the stretch being heard was cut from the last without a pause, and so begins with the end of it. */
  isCut: boolean
  /** All that was heard of the last stretch, though none of it may be the recital's. */
  last: string[]
  /** The word last waited at, or the first of all: what is before it is graded, and stays so. */
  from: number
  kept: Pick<Recital, 'grades' | 'heardAs' | 'extras' | 'extra'>
  /** The mistakes waited at, by word: each stays one, though the word was said right after. */
  slips: ReadonlyMap<number, { grade: WordGrade; heardAs: string | undefined }>
  /** The words marked mistakes and gone past: in sight since, one said after is not remembered, nor a mistake if it was misheard. */
  marked: ReadonlySet<number>
  /** Words the careful hearing left out, that a quicker one had heard: not clear, but no mistake. */
  passed: ReadonlySet<number>
  isHeld: boolean
  /** Whether what was heard since the word at `from` is known to begin at it, or after: no run at it is looked for. */
  isPast: boolean
  /** How many times the reciter was stopped, or said something else where they were. */
  stops: number
  /** How far the last hearing of the stretch going on came in the text, on its own. */
  alone: number
  /** The words it had right, and those the one before it had right too. */
  rightAlone: ReadonlySet<number>
  heardSince: ReadonlySet<number>
  /** How far the words heard are in sight, though not all are settled: no grade is taken from it. */
  inSight: number
}

export const NOT_FOLLOWING: Following = {
  heard: [],
  hearing: NO_HEARING,
  isCut: false,
  last: [],
  from: 0,
  kept: { grades: [], heardAs: [], extras: [], extra: 0 },
  slips: new Map(),
  marked: new Set(),
  passed: new Set(),
  isHeld: false,
  isPast: false,
  stops: 0,
  alone: 0,
  rightAlone: new Set(),
  heardSince: new Set(),
  inSight: 0,
}

// Between two stretches heard that were cut without a pause: at the end of one, and before the next.
const CUT = '…'

/** What a stretch adds to the one before it: all of it, after a pause, though it may begin with the same word. */
const added = (following: Following, words: string[], isCut: boolean) => (isCut ? afterLast(following.last, words) : words)

// The text from a word on, the same array each time: what is settled of a recital is kept by it.
const rests = new WeakMap<string[], { from: number; rest: string[] }>()
const restOf = (expected: string[], from: number) => {
  if (from === 0) {
    return expected
  }
  const known = rests.get(expected)
  if (known?.from === from) {
    return known.rest
  }
  const rest = expected.slice(from)
  rests.set(expected, { from, rest })

  return rest
}

// How far back of the word waited at a reciter may go to take a run at it.
const RUN_UP = 60

/** How many words from one on, in a row, the reciter need not say. */
const freeFrom = (at: number, expected: string[], isFree: IsFree) => {
  let count = 0
  while (at + count < expected.length && isFree(at + count)) {
    count++
  }

  return count
}

/**
 * Words heard since the recital stopped at a word, without those the reciter went back to,
 * to come to it from: the ayah begun again.
 */
function withoutRunUp(words: string[], expected: string[], from: number, isFree: IsFree): string[] {
  const start = Math.max(0, from - RUN_UP)
  const next = from + freeFrom(from, expected, isFree)
  const text = expected.slice(start, next + words.length + GROUP)
  let left = words
  while (from > 0 && left.length > 0) {
    // What fits as it is, with the words shown or going on after them, may have words the text before it has too.
    if ([from, next].some(at => left.every((word, i) => isAlike(plain(word), expected[at + i] ?? '')))) {
      break
    }
    const { places } = align(text, left, true, i => isFree(start + i))
    const last = places.findLastIndex(place => place >= 0 && place < from - start)
    // A word or two alike among others is no run at it, nor is one alone, but the one just before.
    const before = places.slice(0, last + 1).filter(place => place >= 0).length
    const isRun = last === 0 ? places[0] === from - start - 1 : before >= 2 && before * 3 >= (last + 1) * 2
    if (!isRun) {
      break
    }
    left = left.slice(last + 1)
  }

  return left
}

/** Of the words heard since `following.from`, those said from there on. */
const saidFrom = ({ from, isPast }: Following, expected: string[], words: string[], isFree: IsFree) => {
  const without = (some: string[]) => (isPast ? some : withoutRunUp(some, expected, from, isFree))
  // The basmala may be the text's own, gone back to: looked for first as that.
  const left = without(words)

  return left === words ? without(withoutFormulas(words, restOf(expected, from), freeFrom(from, expected, isFree))) : left
}

// How far back to look for where a reciter goes on past the last word to recite.
const NEAR_END = 80

/**
 * Whether words heard go on past the last word to recite, into what the text has after it:
 * from its beginning, three words of it or all that was said last, and not as much of the
 * words to recite themselves, begun again.
 */
function goesPast(words: string[], expected: string[], after: string[]): boolean {
  const said = words.slice(-NEAR_END).map(plain)
  const own = expected.slice(-NEAR_END)
  const alike = (from: number, text: string[], at: number) => {
    let count = 0
    while (from + count < said.length && at + count < text.length && isAlike(said[from + count] as string, text[at + count] as string)) {
      count++
    }

    return count
  }

  return said.some((_, i) => {
    const on = alike(i, after, 0)


    return on > 0 && (on >= 3 || i + on === said.length) && own.every((_, at) => alike(i, own, at) < on)
  })
}

// How many of the words said past the end must be what the text has there, for them to be a
// going on, of which the model misheard one: not an ayah that begins as that does.
const GOING_ON = 0.75

/** Of words said once the text was said to its end, those that are neither what it has `after` it nor of it again. */
function strayAfter(words: string[], text: string[], after: string[]): string[] {
  const all = words.filter(word => !isUnsure(word)).map(plain)
  const alike = inStretch(all, text.slice(-NEAR_END))
  if (alike >= Math.min(2, all.length) && alike * 2 >= all.length) {
    return []
  }
  const on = grade(after, words)
  const before = on.extras.filter(run => run.at === 0).flatMap(run => run.words)
  const isGoneOn = isSaid(on.grades[0]) && on.grades.filter(isSaid).length >= (all.length - before.length) * GOING_ON

  return isGoneOn ? before : all
}

/**
 * The same as `grade`, of words that say the text to its end and then more: the text is
 * judged on what was said up to there. Of the places it may have ended, the one that
 * leaves the fewest mistakes. Nothing, if they do not say it to its end.
 */
function gradeToEnd(text: string[], words: string[], isFree: IsFree, after: string[]): ReturnType<typeof grade> | undefined {
  const ending = text.slice(-2)
  let best: ReturnType<typeof grade> | undefined
  let fewest = Infinity
  for (let end = Math.max(ending.length, words.length - NEAR_END); ending.length > 0 && end < words.length; end++) {
    const said = words.slice(0, end)
    // An ayah after it may end as it does.
    if (!ending.every((word, k) => isAlike(plain(said[end - ending.length + k] as string), word)) || goesPast(said, text, after)) {
      continue
    }
    const graded = grade(text, said, isFree)
    if (graded.reached < text.length || !isSaid(graded.grades.at(-1))) {
      continue
    }
    const stray = strayAfter(words.slice(end), text, after)
    const mistakes = graded.grades.filter((grade, i) => !isSaid(grade) && !isFree(i)).length + graded.extras.reduce((sum, run) => sum + run.words.length, stray.length)
    if (mistakes < fewest) {
      fewest = mistakes
      best =
        stray.length === 0 ? graded : { ...graded, extras: [...graded.extras, { at: text.length, words: stray }], extra: graded.extra + stray.length }
    }
  }

  return best
}

// The words to recite with those after them, the same array each time.
const wholes = new WeakMap<string[], { after: string[]; whole: string[] }>()
const wholeOf = (expected: string[], after: string[]) => {
  const known = wholes.get(expected)
  if (known?.after === after) {
    return known.whole
  }
  const whole = [...expected, ...after]
  wholes.set(expected, { after, whole })

  return whole
}

/**
 * How words heard since `following.from` compare with the text from there. Gone on past its
 * end, to what comes `after` it, is no mistake; nor does a word of that stand for one left out.
 */
const gradeFrom = (following: Following, expected: string[], words: string[], isFree: IsFree, after: string[]): ReturnType<typeof grade> => {
  const { from } = following
  const said = saidFrom(following, expected, words, isFree)
  const toEnd = gradeToEnd(restOf(expected, from), said, i => isFree(from + i), after)
  if (toEnd || !goesPast(said, expected, after)) {
    return toEnd ?? grade(restOf(expected, from), said, i => isFree(from + i))
  }
  const graded = grade(restOf(wholeOf(expected, after), from), said, i => isFree(from + i))
  const left = expected.length - from
  const extras = graded.extras.filter(run => run.at < left)

  return {
    ...graded,
    grades: graded.grades.slice(0, left),
    heardAs: graded.heardAs.slice(0, left),
    reached: Math.min(graded.reached, left),
    extras,
    extra: extras.reduce((sum, run) => sum + run.words.length, 0),
    tail: graded.reached > left ? [] : graded.tail,
  }
}

/** The words to recite, from where the stretches heard so far have got to. */
const textOf = (following: Following, expected: string[], isFree: IsFree, after: string[]): TextHeard => ({
  expected,
  from: following.from + gradeFrom(following, expected, following.heard.flat(), isFree, after).reached,
})

/** Whether a word was said, if not clearly. */
const isSaid = (grade: WordGrade | undefined) => grade === 'ok' || grade === 'unclear'

// Words left out in a row, as many as these, are the reciter's doing; one alone is as often the
// model's, that mishears a word in so many of a reciter who makes no mistake.
const LEFT_OUT = 2
// So many words said after a mistake, the reciter has gone on.
const WENT_ON = 2
// At the very start, so many words may be lost before the mic, or the model, has caught up.
const LOST_START = 4
// Another text said in place of this one, sure enough to be waited at: so many words of it.
const OTHER_TEXT = 4
/** How many of some words, without their marks, the model was sure of: they are in what was `heard` unmarked. */
const sureOf = (some: string[], heard: string[]) => some.filter(word => heard.includes(word)).length

/**
 * The mistakes in what was heard since the recital last waited, and which of them it waits
 * at: some words in a row of which nothing was heard, with the text gone on with after them.
 * The others are marked mistakes, and gone past: a word left out, or words heard otherwise,
 * are as often misheard. The word waited at is gone past once something is said in its place,
 * or it is come to from before.
 */
function mistakesIn(following: Following, part: Recital, expected: string[], isFree: IsFree, words: string[]) {
  const { from, passed, isHeld } = following
  const isMistake = (i: number) => {
    const grade = part.grades[i]

    return i < part.reached && !isSaid(grade) && !isFree(from + i) && !(grade === 'missed' && passed.has(from + i))
  }
  // The mistakes in a row that one is of: where they begin, and where what is after them does.
  const runAt = (i: number): [number, number] => {
    let [start, end] = [i, i + 1]
    while (start > 0 && isMistake(start - 1)) {
      start--
    }
    while (isMistake(end)) {
      end++
    }

    return [start, end]
  }
  const isAtEnd = from + part.reached === expected.length
  const isStop = (i: number) => {
    const [start, end] = runAt(i)
    const isThere = (at: number) => at >= start && at <= end
    const other = part.extras.filter(run => isThere(run.at)).flatMap(run => run.words)
    const heardThere =
      part.grades.slice(start, end).filter(grade => grade === 'wrong').length + (part.garbled?.filter(isThere).length ?? 0) + (sureOf(other, words) < OTHER_TEXT ? other.length : 0)
    if (start === 0 && isHeld) {
      return heardThere === 0 && saidFrom(following, expected, words, isFree).length === words.length
    }
    const isLostStart = from + start === 0 && end <= LOST_START

    return end - start >= LEFT_OUT && heardThere * 2 < end - start && !isLostStart
  }
  /** Only just made, it is not known yet whether the reciter goes on: nothing past it counts, nor is it waited at. */
  const isOpen = (i: number) => part.reached - runAt(i)[1] < WENT_ON && !isAtEnd

  return { isMistake, isStop, isPast: (i: number) => !isStop(i) && !isOpen(i) }
}

/**
 * The recital stopped at the first of some words left out or said wrong, or where another text was
 * said: nothing said past it counts, and it goes on once that word is said.
 */
function heldBack(following: Following, expected: string[], isFree: IsFree, after: string[]): Following {
  const { from, kept, slips, passed, isHeld, stops } = following
  const words = following.heard.flat()
  const part = gradeFrom(following, expected, words, isFree, after)
  const { isMistake, isStop } = mistakesIn(following, part, expected, isFree, words)
  const slip = part.grades.findIndex((_, i) => isMistake(i) && isStop(i))
  // Of a noise or a talk nearby, the model is not sure.
  const isWaiting = isHeld && part.reached === 0
  const stray = notInText(part).find(run => run.at >= part.reached && (isWaiting || sureOf(run.words, words) >= OTHER_TEXT))
  // Words from further on in the text are not another text: what is before them was left out.
  const ahead = slip < 0 && isFromAhead(part.tail, expected, from + part.reached)
  // The whole text said, there is no word to wait at: what was said after it is told of, no more.
  const isWhole = slip < 0 && from + part.reached === expected.length
  if (isWhole || (slip < 0 && !stray && !ahead)) {
    // Waited at still, what was said so far is forgotten: only what comes next can be the word.
    if (part.reached === 0) {
      return isHeld ? { ...following, heard: [] } : following
    }
    // Well past the word, a run at it is looked for no more: each would take longer than the last.
    const isPast = following.isPast || words.length > RUN_UP

    return { ...following, isHeld: false, isPast, heard: isPast && !following.isPast ? [saidFrom(following, expected, words, isFree)] : following.heard }
  }
  const at = slip < 0 ? part.reached : slip
  const stopped = { ...following, heard: [], isHeld: true, isPast: false, stops: stops + 1 }
  const isAhead = ahead || (stray !== undefined && isFromAhead(stray.words, expected, from + at))
  if (isHeld && at === 0) {
    // Another text said while waited at is told of too, once: whole, though a word of it is one of these.
    const said = saidFrom(following, expected, words, isFree).filter(word => !isUnsure(word))
    const isOther = notInText(part).length > 0 && !isAhead && !isFromAhead(said, expected, from)
    const isNew = isOther && !kept.extras.some(run => run.at === from && run.words.join(' ') === said.join(' '))

    return isNew ? { ...stopped, kept: { ...kept, extras: [...kept.extras, { at: from, words: said }], extra: kept.extra + said.length } } : stopped
  }
  const mistake =
    slip >= 0 ? { grade: part.grades[slip] ?? 'missed', heardAs: part.heardAs[slip] } : isAhead ? { grade: 'missed' as const, heardAs: undefined } : undefined
  const extras = part.extras.filter(run => run.at <= at && !(isAhead && run === stray)).map(run => ({ ...run, at: from + run.at }))

  return {
    ...stopped,
    from: from + at,
    kept: {
      grades: [...kept.grades, ...part.grades.slice(0, at).map((grade, i) => (grade === 'missed' && passed.has(from + i) ? 'unclear' : grade))],
      heardAs: [...kept.heardAs, ...part.heardAs.slice(0, at)],
      extras: [...kept.extras, ...extras],
      extra: kept.extra + extras.reduce((sum, run) => sum + run.words.length, 0),
    },
    slips: mistake && !slips.has(from + at) ? new Map([...slips, [from + at, mistake]]) : slips,
    // Not what was heard past it.
    passed: new Set([...passed].filter(one => one < from + at)),
  }
}

// How far on in the text to look for words said in place of the next; and for one or two, that
// say less, how far on, and how far back they must not be.
const RUN_AHEAD = 200
const JUST_AHEAD = 12
const JUST_BEFORE = 8

/** Whether words are those of the text further on than `at`, and not of what is before it, said again. */
function isFromAhead(words: string[], expected: string[], at: number): boolean {
  if (words.length < 3) {
    const [first, second] = words as [string | undefined, string?]
    const near = expected.slice(at + 1, at + JUST_AHEAD)

    return (
      first !== undefined &&
      first.length >= 3 &&
      !words.some(isUnsure) &&
      near.some((word, i) => word === first && (second === undefined || near[i + 1] === second)) &&
      !expected.slice(Math.max(0, at - JUST_BEFORE), at).includes(first)
    )
  }
  const said = words.map(plain)
  const ahead = inStretch(said, expected.slice(at, at + RUN_AHEAD))

  return ahead * 3 >= said.length * 2 && ahead > inStretch(said, expected.slice(Math.max(0, at - RUN_UP), at))
}

/** What the model wrote, as words: none, if it is its word for noise. */
const wordsOf = (text: string, expected: string[]) => {
  const words = reciteTokens(text)

  return isNoise(words, expected) ? [] : words
}

/** What has been said of the stretch going on, heard before its pause. */
export function followSoFar(following: Following, text: string, expected: string[], isFree: IsFree = NONE_FREE, after: string[] = []): Following {
  const words = wordsOf(text, expected)
  if (words.length === 0) {
    return following
  }
  const isCut = text.startsWith(CUT)
  const next = { ...following, isCut, hearing: hearAgain(following.hearing, words, textOf(following, expected, isFree, after)) }
  // A word heard wrong while it was half said can be settled so, and hold back all that is
  // said after it until the pause. Where this hearing and the last, each on its own, came
  // further in the text, so far the words are in sight: to see only, and graded at the pause.
  const said = saidOf(next, words, expected, isFree, after)
  const alone = following.from + said.length
  const rightAlone = new Set(said.flatMap(({ grade }, i) => (grade === 'ok' ? [following.from + i] : [])))
  const heardSince = new Set([...rightAlone].filter(at => following.rightAlone.has(at)))

  return { ...next, alone, rightAlone, heardSince, inSight: Math.min(alone, following.alone) }
}

/**
 * The careful hearing of a stretch, with what the last hearing before its pause heard
 * after the careful hearing's last words: the
 * careful hearing, of a window cut short of a pause, can leave out the last words said
 * before the cut, which the next window has only the end of.
 */
function beyond(careful: string[], last: string[]): string[] {
  // The careful hearing's last word, if it was not sure of it, may be heard otherwise last:
  // what the last hearing has from there stands in its place.
  for (const drop of isUnsure(careful.at(-1) ?? '') ? [0, 1] : [0]) {
    const sure = careful.slice(0, careful.length - drop)
    for (let n = Math.min(3, sure.length); n >= Math.min(2, sure.length) && n >= 1; n--) {
      const end = sure.slice(-n)
      // Where the careful hearing has the same words before, with what the last had after them,
      // it is there that the last was: a phrase the text says twice.
      const isEarlier = (rest: string[]) =>
        rest.length > 0 &&
        sure.some((_, q) => q + n < sure.length && [...end, ...rest.slice(0, Math.max(1, rest.length - 1))].every((word, k) => sameHeard(word, sure[q + k])))
      for (let p = last.length - n - drop; p >= 0; p--) {
        if (end.every((word, k) => sameHeard(word, last[p + k])) && !isEarlier(last.slice(p + n))) {
          // The careful hearing's word stands if the last hearing was not sure of its own either.
          const isBetter = drop === 0 || !isUnsure(last[p + n] ?? '')

          return isBetter ? [...sure, ...last.slice(p + n)] : [...careful, ...last.slice(p + n + 1)]
        }
      }
    }
  }

  return careful
}

// The ayahs of one word.
const ONE_WORD_AYAHS = new Set(
  'الم المص كهيعص طه طسم يس حم عسق والطور الرحمن مدهامتان الحاقة والفجر والضحى القارعة والعصر'.split(' ').map(reciteFold),
)

/**
 * One word heard on its own, or twice, like none of the text about where the reciter is: a breath,
 * a word said aside, or the model making a word of a noise, not the recital. Not one that
 * is an ayah, plainly heard: that is another ayah said in place of this.
 */
function isStray(words: string[], following: Following, expected: string[], isFree: IsFree, after: string[]): boolean {
  const said = new Set(words.map(plain))
  if (words.length === 0 || words.length > 2 || said.size !== 1) {
    return false
  }
  const word = plain(words[0] as string)
  if (ONE_WORD_AYAHS.has(word) && !words.some(isUnsure)) {
    return false
  }
  const at = textOf(following, expected, isFree, after).from
  const next = at + freeFrom(at, expected, isFree)
  const near = [...expected.slice(Math.max(0, at - 5), at + 8), ...expected.slice(next, next + 8)]

  return !near.some(token => isAlike(word, token) || soundsLike(word, token) >= 0.5)
}

/**
 * A stretch heard carefully at its pause: with the start the model may have dropped, from
 * what was settled before the pause, and without what the last stretch heard too.
 */
export function followStretch(following: Following, text: string, expected: string[], isFree: IsFree = NONE_FREE, after: string[] = []): Following {
  const careful = wordsOf(text, expected)
  const against = textOf(following, expected, isFree, after)
  // The isti'adha and basmala alone: the recital heard after them on the way was not heard
  // again, or is in the next stretch.
  const isOpening = careful.length > 0 && withoutFormulas(careful, expected.slice(against.from)).length === 0
  const all = isOpening ? careful : withStart(following.hearing.settled, beyond(careful, following.hearing.last), against)
  const found = added(following, all, text.startsWith(CUT))
  const stretch = isStray(found, following, expected, isFree, after) ? [] : found
  const next = { ...following, heard: stretch.length > 0 ? [...following.heard, stretch] : following.heard, hearing: NO_HEARING, isCut: false, last: all }
  // What the last hearing before the pause had of the stretch, and the careful one has not.
  const quick = gradeFrom(following, expected, [...following.heard.flat(), ...added(following, following.hearing.last, following.isCut)], isFree, after).grades
  const gap = quick.findIndex(grade => !isSaid(grade))
  const passed = quick.slice(0, gap < 0 ? undefined : gap).flatMap((grade, i) => (grade === 'ok' ? [following.from + i] : []))

  const held = heldBack({ ...next, passed: new Set([...following.passed, ...passed]), alone: 0, rightAlone: new Set(), heardSince: new Set() }, expected, isFree, after)

  // Cut short of a pause, the stretch may end before words already in sight: the next has them.
  // At a pause, words it has not were not said.
  const isShort = careful.length > 0 && text.endsWith(CUT)

  const marked = recitalOf(held, expected, isFree, after).grades.flatMap((grade, i) =>
    (grade === 'wrong' || grade === 'missed') && !held.slips.has(i) && !held.marked.has(i) ? [i] : [],
  )

  return { ...held, marked: marked.length > 0 ? new Set([...held.marked, ...marked]) : held.marked, inSight: isShort && !held.isHeld ? (recitalOf(following, expected, isFree, after).inSight ?? 0) : 0 }
}

/** The reciter has stopped: what was settled of the stretch going on stands. */
export const followEnd = (following: Following, expected: string[], isFree: IsFree = NONE_FREE, after: string[] = []): Following =>
  heldBack(
    {
      ...following,
      heard: following.hearing.settled.length > 0 ? [...following.heard, added(following, following.hearing.settled, following.isCut)] : following.heard,
      hearing: NO_HEARING,
      isCut: false,
      last: [],
      alone: 0,
      rightAlone: new Set(),
      heardSince: new Set(),
      inSight: 0,
    },
    expected,
    isFree,
    after,
  )

/**
 * The words of the text said, one after another, from where the recital last waited to the
 * end of `last`, heard of the stretch going on. Past a word not said, none counts.
 */
function saidOf(
  following: Following,
  last: string[],
  expected: string[],
  isFree: IsFree,
  after: string[],
  before = gradeFrom(following, expected, following.heard.flat(), isFree, after),
): { grade: WordGrade | undefined; heardAs: string | undefined }[] {
  const { from, passed } = following
  // Its last words, if the model was not sure of them, not yet: from the start of a word,
  // or a breath, it may write the word that comes next in the text, not yet said.
  const sure = last.slice(0, last.findLastIndex(word => !isUnsure(word)) + 1)
  const heard = added(following, sure, following.isCut)
  const soFar = isStray(heard, following, expected, isFree, after) ? [] : heard
  const words = [...following.heard.flat(), ...soFar]
  const part = soFar.length > 0 ? gradeFrom(following, expected, words, isFree, after) : before
  const { isPast } = mistakesIn(following, part, expected, isFree, words)
  const said: { grade: WordGrade | undefined; heardAs: string | undefined }[] = []
  for (let i = 0; i < part.reached; i++) {
    const at = from + i
    const [grade, heardAs] = [part.grades[i], part.heardAs[i]]
    const isSure = grade === 'ok' || (grade === 'unclear' && (i < before.reached || isShortened(heardAs ?? '', expected[at] as string)))
    const isPassed = grade === 'missed' && passed.has(at)
    if (!isSure && !isFree(at) && !isPassed) {
      if (grade === 'unclear' ? !part.grades.slice(i + 1, part.reached).includes('ok') : !isPast(i)) {
        break
      }
      // Called a mistake, or unclear, once it is heard carefully: until then it stays hidden, and what follows it shows.
      said.push(i < before.reached ? { grade, heardAs } : { grade: undefined, heardAs: undefined })
      continue
    }
    said.push({ grade: isPassed ? 'unclear' : grade, heardAs })
  }

  return said
}

/**
 * How the recital followed so far compares with the text. Of the stretch going on, only
 * the words said show yet, one after another: the model hears it again at its pause, more
 * carefully, before a word of it is called a mistake. Past a word not said, none shows.
 */
export function recitalOf(following: Following, expected: string[], isFree: IsFree = NONE_FREE, after: string[] = []): Recital {
  const { from, kept, slips, marked, isHeld } = following
  const before = gradeFrom(following, expected, following.heard.flat(), isFree, after)
  const grades = new Array<WordGrade | undefined>(expected.length).fill(undefined)
  const heardAs = new Array<string | undefined>(expected.length).fill(undefined)
  kept.grades.forEach((grade, i) => (grades[i] = grade))
  kept.heardAs.forEach((said, i) => (heardAs[i] = said))
  const said = saidOf(following, following.hearing.last, expected, isFree, after, before)
  said.forEach((word, i) => {
    grades[from + i] = word.grade
    heardAs[from + i] = word.heardAs
  })
  const reached = from + said.length
  const inSight = Math.max(reached, following.inSight)
  for (const at of marked) {
    grades[at] = grades[at] === 'ok' ? 'unclear' : grades[at]
  }
  for (const [at, slip] of slips) {
    grades[at] = slip.grade
    heardAs[at] = slip.heardAs
  }

  return {
    grades,
    heardAs,
    reached,
    extra: kept.extra + before.extra,
    extras: [...kept.extras, ...before.extras.map(run => ({ ...run, at: from + run.at }))],
    heldAt: isHeld && inSight === from && !isFree(from) ? from : undefined,
    inSight,
    heardSince: following.heardSince,
  }
}

/**
 * Where in a stretch, from 0 to 1, each word of the text heard in it was said, by how long
 * the words are: those the recital had yet to come to, or of the ayah it was in.
 */
export function placesIn(text: string, expected: string[], from: number, to: number): { index: number; start: number; end: number }[] {
  const words = reciteTokens(text)
  // However far on in it: an ayah shown may come first, unsaid.
  const { places } = alignWhole(expected.slice(from, to), words, true, NONE_FREE, to - from)
  const total = words.reduce((sum, word) => sum + word.length, 0)
  let at = 0

  return words.flatMap((word, i) => {
    const start = at / total
    at += word.length
    const place = places[i] as number

    return place < 0 ? [] : [{ index: from + place, start, end: at / total }]
  })
}

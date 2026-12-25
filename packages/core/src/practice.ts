// Reciting for practice: what part of a surah, the words the reciter asked to be shown,
// and what to go over afterwards.

import type { Recital, ReciteWord, WordGrade } from './recite.ts'
import type { AyahRef, PackLayout, QuranMeta } from './types.ts'

/** Some ayahs of one surah, from the first to the last, both included. */
export interface AyahRange {
  surah: number
  from: number
  to: number
}

/** The ayahs that end on a page, in order: those a reciter finishes by its last line. */
export function ayahsEndingOn(layout: PackLayout, page: number): AyahRef[] {
  return (layout.pages[page - 1]?.lines ?? []).flatMap(line =>
    line.t === 'ayah' ? line.w.filter(([, , , , , kind]) => kind === 1).map(([surah, ayah]) => ({ surah, ayah })) : [],
  )
}

/** From an ayah to the last one of its surah that ends on the page; the ayah alone if it runs on past it. */
export function rangeOnPage(layout: PackLayout, page: number, { surah, ayah }: AyahRef): AyahRange {
  const last = ayahsEndingOn(layout, page).findLast(one => one.surah === surah && one.ayah >= ayah)

  return { surah, from: ayah, to: last?.ayah ?? ayah }
}

/** From an ayah to the end of its surah. */
export const rangeToEnd = (meta: QuranMeta, { surah, ayah }: AyahRef): AyahRange => ({
  surah,
  from: ayah,
  to: meta.surahs[surah - 1]?.ayahCount ?? ayah,
})

/** A word as the Mushaf prints it: several words to recite can share one. */
export const printedKey = ({ surah, ayah, position }: { surah: number; ayah: number; position: number }) => `${surah}:${ayah}:${position}`

/**
 * The word to show a reciter who asks for the next: the first not reached and not shown
 * yet, so that asking again shows the one after. Its index in `words`.
 */
export function nextToShow(words: ReciteWord[], recital: Recital, shown: ReadonlySet<string>): number | undefined {
  for (let i = recital.reached; i < words.length; i++) {
    if (!shown.has(printedKey(words[i] as ReciteWord))) {
      return i
    }
  }

  return undefined
}

/** The first word of each ayah, by where it is printed. */
export const firstWords = (words: ReciteWord[]): Set<string> => new Set(words.filter(word => word.position === 1).map(printedKey))

/** The words of an ayah from the one at `index` to its end, by where they are printed. */
export function restOfAyah(words: ReciteWord[], index: number): string[] {
  const start = words[index]

  return start ? words.slice(index).filter(word => word.surah === start.surah && word.ayah === start.ayah).map(printedKey) : []
}

/** How a printed word went: its worst grade, or `shown` if it was shown and not recited wrong. */
export type Outcome = WordGrade | 'shown'

const WORSE: Record<Outcome, number> = { ok: 0, shown: 1, unclear: 2, missed: 3, wrong: 4 }

export interface PracticedWord {
  surah: number
  ayah: number
  position: number
  outcome: Outcome
  /** Shown before it was recited, whatever came of it. */
  isShown: boolean
  /** For a word heard otherwise, what was heard. */
  heard: string | undefined
}

/** The grade of each printed word reached: the worst of the words that share it, and `ok` only once all of them are heard. */
export function printedGrades(words: ReciteWord[], grades: (WordGrade | undefined)[]): Map<string, { grade: WordGrade; index: number }> {
  const byKey = new Map<string, { grade: WordGrade; index: number }>()
  const unheard = new Set<string>()
  words.forEach((word, index) => {
    const key = printedKey(word)
    const grade = grades[index]
    if (grade === undefined) {
      unheard.add(key)

      return
    }
    const before = byKey.get(key)
    if (!before || WORSE[grade] > WORSE[before.grade]) {
      byKey.set(key, { grade, index })
    }
  })
  for (const key of unheard) {
    if (byKey.get(key)?.grade === 'ok') {
      byKey.delete(key)
    }
  }

  return byKey
}

/**
 * Each printed word that was reached or shown, and how it went. A word the reciter had
 * shown is never `ok`: it was read, not remembered; passed over, it was helped with, not
 * forgotten. One the app gives every reciter (`given`: an ayah's first word) says nothing
 * of their memory, so it counts only if it was a mistake.
 */
export function outcomesOf(words: ReciteWord[], recital: Recital, shown: ReadonlySet<string>, given: ReadonlySet<string> = new Set()): PracticedWord[] {
  const graded = printedGrades(words, recital.grades)
  const outcomes = new Map<string, PracticedWord>()
  for (const word of words) {
    const key = printedKey(word)
    const at = graded.get(key)
    const isShown = shown.has(key)
    if (outcomes.has(key) || (at ? at.grade === 'ok' && !isShown && given.has(key) : !isShown)) {
      continue
    }
    const outcome: Outcome = !at || (isShown && (at.grade === 'ok' || at.grade === 'missed')) ? 'shown' : at.grade
    outcomes.set(key, { surah: word.surah, ayah: word.ayah, position: word.position, outcome, isShown, heard: at && recital.heardAs[at.index] })
  }

  return [...outcomes.values()]
}

/** How many words went each way; `shown` counts every word shown, those then recited wrong too. */
export type OutcomeCounts = Record<Outcome, number>

export function countOutcomes(outcomes: PracticedWord[]): OutcomeCounts {
  const counts: OutcomeCounts = { ok: 0, shown: 0, unclear: 0, missed: 0, wrong: 0 }
  for (const { outcome, isShown } of outcomes) {
    if (outcome !== 'shown') {
      counts[outcome]++
    }
    if (isShown) {
      counts.shown++
    }
  }

  return counts
}

/** Words heard on end up to the last before a recital is taken to have come to its end. */
const RUN_IN = 8
/** Words missed in a row that are a jump, not a slip: on the way, and just before the end. */
const JUMP = 4
const JUMP_NEAR_END = 2
/** Words recited on from a jump that show an ayah was forgotten, not the ending said early: more than any refrain has. */
const GONE_ON = 20

/**
 * Whether a recital has come to the last word by reciting its way there. A phrase like
 * the ending said early, as Ar-Rahman's refrain is, reaches it too, but by a jump.
 */
export function isComplete({ grades }: Recital): boolean {
  const last = grades.at(-1)
  if (last !== 'ok' && last !== 'unclear') {
    return false
  }
  let missed = 0

  return grades.every((grade, i) => {
    missed = grade === 'missed' ? missed + 1 : 0
    const after = grades.length - i - 1

    return missed < (after < RUN_IN ? JUMP_NEAR_END : JUMP) || after >= GONE_ON
  })
}

/**
 * What is left to go over in an ayah recited again: what went wrong this time, and what
 * had and was not reached.
 */
export function afterRetry(before: PracticedWord[], again: PracticedWord[]): PracticedWord[] {
  const now = new Map(again.map(word => [printedKey(word), word]))
  const left = before.filter(word => !now.has(printedKey(word)))

  return [...left, ...again.filter(word => word.outcome !== 'ok')].sort((a, b) => a.position - b.position)
}

/** The ayahs with something to go over, in order, each with its words that were not plainly right. */
export function toGoOver(outcomes: PracticedWord[]): { surah: number; ayah: number; words: PracticedWord[] }[] {
  const ayahs: { surah: number; ayah: number; words: PracticedWord[] }[] = []
  for (const word of outcomes) {
    if (word.outcome === 'ok') {
      continue
    }
    const last = ayahs.at(-1)
    if (last?.surah === word.surah && last.ayah === word.ayah) {
      last.words.push(word)
    } else {
      ayahs.push({ surah: word.surah, ayah: word.ayah, words: [word] })
    }
  }

  return ayahs
}

/** The text a printed word shows, as the Mushaf writes it, by `printedKey`. */
export function printedWords(layout: PackLayout): Map<string, string> {
  const texts = new Map<string, string>()
  for (const page of layout.pages) {
    for (const line of page.lines) {
      if (line.t === 'ayah') {
        for (const [surah, ayah, position, , text, kind] of line.w) {
          if (kind === 0) {
            texts.set(printedKey({ surah, ayah, position }), text)
          }
        }
      }
    }
  }

  return texts
}

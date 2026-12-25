import { readFileSync } from 'node:fs'

import { describe, expect, test } from 'vitest'

import { afterLast, afterSettled, followEnd, followSoFar, followStretch, type Following, gradeRecital, NOT_FOLLOWING, recitalOf, hearAgain, hearingSoFar, isNoise, NO_HEARING, notInText, placesIn, positionsOf, withStart, reciteIndex, reciteTokens, tally, withoutFormulas, type PackLayout, type SearchText } from '../src/index.ts'

const read = <T>(path: string) => JSON.parse(readFileSync(new URL(`../../../data/${path}`, import.meta.url), 'utf8')) as T
const searchText = read<SearchText>('search-text.json')
const layout = read<PackLayout>('packs/qcf-v2/layout.json')
const index = reciteIndex(searchText, layout)

const tokens = (from: [number, number], to: [number, number]) =>
  index.words({ surah: from[0], ayah: from[1] }, { surah: to[0], ayah: to[1] }).map(word => word.token)

describe('the words to recite', () => {
  test('every ayah maps onto the Mushaf: every printed word is someone, in order', () => {
    const counts = new Map<string, number>()
    for (const page of layout.pages) {
      for (const line of page.lines) {
        if (line.t === 'ayah') {
          for (const [surah, ayah, , , , kind] of line.w) {
            if (kind === 0) {
              counts.set(`${surah}:${ayah}`, (counts.get(`${surah}:${ayah}`) ?? 0) + 1)
            }
          }
        }
      }
    }
    for (const [surah, ayah] of searchText.ayahs) {
      const positions = index.words({ surah, ayah }, { surah, ayah }).map(word => word.position)
      const printed = counts.get(`${surah}:${ayah}`) ?? 0
      expect(new Set(positions).size, `${surah}:${ayah}`).toBe(printed)
      expect(positions, `${surah}:${ayah}`).toEqual([...positions].sort((a, b) => a - b))
    }
  })

  test('the vocative is one word, as the Mushaf prints it', () => {
    const words = index.words({ surah: 2, ayah: 21 }, { surah: 2, ayah: 21 })
    expect(words[0]).toMatchObject({ position: 1, token: 'يايها' })
    expect(words[1]).toMatchObject({ position: 2, token: 'الناس' })
    expect(reciteTokens('يَا أَيُّهَا النَّاسُ')).toEqual(['يايها', 'الناس'])
    expect(reciteTokens('يا أيها الناس')).toEqual(reciteTokens('ياأيها الناس'))
  })

  test('words the standard spelling splits in three share their one Mushaf word', () => {
    // "يَبۡنَؤُمَّ" is "يا ابن أم"; "إِلۡيَاسِينَ" is "إل ياسين".
    expect(positionsOf(['قال', 'يا', 'ابن', 'أم', 'لا'], ['قَالَ', 'يَبۡنَؤُمَّ', 'لَا'])).toEqual([1, 2, 2, 2, 3])
    expect(index.words({ surah: 37, ayah: 130 }, { surah: 37, ayah: 130 }).map(word => word.position)).toEqual([1, 2, 3, 3])
  })

  test('ranges run across surahs, and a range backwards is empty', () => {
    expect(tokens([1, 7], [2, 1]).slice(-1)).toEqual(['الم'])
    expect(tokens([2, 1], [1, 7])).toEqual([])
  })
})

describe('grading a recital', () => {
  const mulk = tokens([67, 1], [67, 2])
  const heard = (text: string) => reciteTokens(text)
  const say = (skip: number[] = []) => mulk.filter((_, i) => !skip.includes(i)).join(' ')

  test('a whole recital, word for word, is all right', () => {
    const recital = gradeRecital(mulk, heard(say()))
    expect(tally(recital)).toEqual({ ok: mulk.length, unclear: 0, wrong: 0, missed: 0, extra: 0, strays: 0 })
    expect(recital.reached).toBe(mulk.length)
  })

  test('the words not reached yet are not graded', () => {
    const recital = gradeRecital(mulk, heard('تبارك الذي بيده الملك'))
    expect(recital.reached).toBe(4)
    expect(recital.grades.slice(4).every(grade => grade === undefined)).toBe(true)
  })

  test('a skipped word is missed; one said instead of another is wrong, with what was heard', () => {
    const skipped = gradeRecital(mulk, heard(say([2, 3])))
    expect(skipped.grades.slice(0, 5)).toEqual(['ok', 'ok', 'missed', 'missed', 'ok'])

    const swapped = gradeRecital(mulk, heard('تبارك الذي بيده الملك وخلق على كل شيء قدير'))
    expect(swapped.grades[4]).toBe('wrong')
    expect(swapped.heardAs[4]).toBe('وخلق')
  })

  test('a skipped ayah is missed whole', () => {
    const expected = tokens([67, 1], [67, 3])
    const said = [...tokens([67, 1], [67, 1]), ...tokens([67, 3], [67, 3])].join(' ')
    const recital = gradeRecital(expected, heard(said))
    const second = tokens([67, 2], [67, 2]).length
    const first = tokens([67, 1], [67, 1]).length
    // Both begin "الذي خلق": what was missed begins after that, and is as long as the ayah.
    expect(recital.grades.slice(first, first + 2)).toEqual(['ok', 'ok'])
    expect(recital.grades.slice(first + 2, first + 2 + second).every(grade => grade === 'missed')).toBe(true)
    expect(recital.reached).toBe(expected.length)
  })

  test('the isti\'adha and basmala before, and "صدق الله العظيم" after, are not the recital', () => {
    const said = heard(`أعوذ بالله من الشيطان الرجيم بسم الله الرحمن الرحيم ${say()} صدق الله العظيم`)
    expect(withoutFormulas(said, mulk)).toEqual(mulk)
    // Al-Fatihah begins with the basmala: that is recited.
    const fatihah = tokens([1, 1], [1, 2])
    expect(withoutFormulas(heard('بسم الله الرحمن الرحيم الحمد لله رب العالمين'), fatihah)).toEqual(fatihah)
  })

  test('said fast: words parted otherwise are right; with a letter lost, unclear, never right and never a mistake', () => {
    const fatihah = tokens([1, 1], [1, 7])
    // As the model wrote a fast reciter, in the app's log.
    const recital = gradeRecital(fatihah, heard('بسم الله الرحمن الرحيم الحمد لله رب العالمين الرحمن الرحم مالك يوم الدنيك نعبد وإياك نستعين'))
    expect(recital.reached).toBe(fatihah.indexOf('نستعين') + 1)
    // "الرحم", and "الدنيك" for "الدين إياك".
    expect(tally(recital)).toMatchObject({ ok: recital.reached - 3, unclear: 3, wrong: 0, missed: 0, extra: 0 })
    expect(recital.grades[fatihah.indexOf('نستعين')]).toBe('ok')

    // As the model wrote another fast reciter: words regrouped, a letter said once where two meet.
    const regrouped = gradeRecital(fatihah, heard('بسم الله الرحمن الرحيم الحمد لله رب العالم من الرحمن الرحيم ما لكيوم الدنيا كنعبد وإياك نستعينه دنى الصراط المستقيم'))
    expect(tally(regrouped)).toMatchObject({ wrong: 0, missed: 0 })
    expect(regrouped.grades.slice(fatihah.indexOf('مالك'), fatihah.indexOf('مالك') + 4)).toEqual(['ok', 'ok', 'unclear', 'unclear'])
    expect(regrouped.reached).toBe(fatihah.indexOf('المستقيم') + 1)

    // One word heard as two.
    const split = gradeRecital(fatihah, heard('بسم الله الرحمن الرحيم الحمد لله رب العالمين الرحمن الرحيم ما لك يوم الدين'))
    expect(tally(split)).toMatchObject({ ok: 13, wrong: 0, missed: 0, extra: 0 })
  })

  test('a word with a letter the text has not, or that is another word of the Quran, is never right', () => {
    const ayah = tokens([67, 1], [67, 1])
    const longer = gradeRecital(ayah, heard('تبارك الذي بيده المالك وهو على كل شيء قدير'))
    expect(longer.grades[3]).toBe('unclear')
    expect(longer.heardAs[3]).toBe('المالك')

    const fought = ['قاتلوا', 'الذين', 'لا', 'يومنون']
    const shorter = gradeRecital(fought, heard('قتلوا الذين لا يؤمنون'))
    expect(shorter.grades).toEqual(['unclear', 'ok', 'ok', 'ok'])
    expect(shorter.heardAs[0]).toBe('قتلوا')
    const fatihah = tokens([1, 1], [1, 7])
    const fast = gradeRecital(fatihah, heard('بسم الله الرحمن الرحم'))
    expect(fast.grades.slice(0, 4)).toEqual(['ok', 'ok', 'ok', 'unclear'])
    // One letter of two alike makes another word: "إله" is not "الله", though words around it are.
    expect(gradeRecital(['لا', 'اله', 'الا', 'الله'], heard('لا إله إلا إله')).grades[3]).not.toBe('ok')
  })

  test('a word left out is missed, though the words around it hold its letters', () => {
    const ayah = tokens([2, 37], [2, 37])
    const at = ayah.indexOf('هو')
    const recital = gradeRecital(ayah, ayah.filter((_, i) => i !== at))
    expect(recital.grades[at]).toBe('missed')
    expect(tally(recital)).toMatchObject({ ok: ayah.length - 1, missed: 1, wrong: 0 })
  })

  test('a word the model was not sure of is not right, though it is the one', () => {
    const recital = gradeRecital(tokens([112, 1], [112, 1]), heard('قل هو الله أحد؟'))
    expect(recital.grades).toEqual(['ok', 'ok', 'ok', 'unclear'])
  })

  test('another ayah that shares a word with this one shows all the same', () => {
    const ayah = tokens([112, 1], [112, 1])
    expect(notInText(gradeRecital(ayah, heard('الله الصمد')))).toHaveLength(1)
    expect(notInText(gradeRecital(ayah, heard('الله الصمد قل هو الله أحد')))).toHaveLength(1)
  })

  test('another ayah much like this one shows, though this one is said right after it', () => {
    const ayah = tokens([113, 1], [113, 1])
    const said = followStretch(followStretch(NOT_FOLLOWING, 'قل أعوذ برب الناس', ayah), 'قل أعوذ برب الفلق', ayah)
    expect(recitalOf(said, ayah).extras.flatMap(run => run.words)).toEqual(['الناس'])
    const third = tokens([109, 3], [109, 3])
    const corrected = [...tokens([109, 4], [109, 4]), ...third]
    expect(gradeRecital(third, corrected).extras.flatMap(run => run.words)).toEqual(['انا', 'عبدتم'])
  })

  test('a letter added where two words meet is not passed over', () => {
    expect(gradeRecital(tokens([112, 1], [112, 1]), heard('قل لهو الله أحد')).grades.slice(0, 2)).not.toContain('ok')
    expect(gradeRecital(tokens([1, 2], [1, 2]), heard('الحمد لله رب بالعالمين')).grades[3]).not.toBe('ok')
  })

  test('a long recital that jumps on, or is begun again, is followed as a short one is', () => {
    const text = tokens([2, 1], [2, 60])
    const jumped = gradeRecital(text, [...text.slice(0, 110), ...text.slice(235, 280)])
    expect(jumped.reached).toBe(280)
    expect(tally(jumped)).toMatchObject({ ok: 155, extra: 0 })
    const again = gradeRecital(text, [...text.slice(0, 110), ...text.slice(0, 165)])
    expect(again.reached).toBe(165)
    expect(tally(again)).toMatchObject({ ok: 165, extra: 0 })
  })

  test('a window cut from one that held only noise shares nothing with the one before', () => {
    const text = tokens([30, 6], [30, 7])
    const [first, second] = [tokens([30, 6], [30, 6]), tokens([30, 7], [30, 7])]
    const said = [first.join(' '), '… والمؤمنين', `… ${second.join(' ')}`].reduce((following, one) => followStretch(following, one, text), NOT_FOLLOWING)
    expect(tally(recitalOf(said, text))).toMatchObject({ ok: text.length, missed: 0 })
  })

  test('the same word ends an ayah and begins the next: said twice, across a pause, both are right', () => {
    const text = tokens([30, 6], [30, 7])
    const [first, second] = [tokens([30, 6], [30, 6]), tokens([30, 7], [30, 7])]
    const paused = followStretch(followStretch(NOT_FOLLOWING, first.join(' '), text), second.join(' '), text)
    expect(tally(recitalOf(paused, text))).toMatchObject({ ok: text.length, missed: 0 })
    // Cut with no pause between, the second stretch begins with the end of the first, heard again.
    const cut = followStretch(followStretch(NOT_FOLLOWING, first.join(' '), text), `… ${second.join(' ')}`, text)
    expect(recitalOf(cut, text)).toMatchObject({ heldAt: undefined, reached: text.length })
    expect(recitalOf(cut, text).grades[first.length]).toBe('missed')
  })

  test('a long recital is followed as it goes, each mistake where it was made, in no more time than a short one', () => {
    const text = tokens([2, 1], [2, 100])
    const said = [...text]
    said[500] = 'زيتون'
    said[1100] = 'قنطرة'
    said.splice(1300, 1)
    const recital = gradeRecital(text, said)
    expect(recital.reached).toBe(text.length)
    expect(recital.grades.flatMap((grade, i) => (grade === 'ok' ? [] : [i]))).toEqual([500, 1100, 1300])
    // Heard on, only what is new is compared: far less than all of it again.
    const started = performance.now()
    for (let n = said.length - 10; n < said.length; n++) {
      gradeRecital(text, said.slice(0, n))
    }
    expect(performance.now() - started).toBeLessThan(2000)
    // What was heard before it changes, and so do its grades.
    expect(gradeRecital(text, text).grades.every(grade => grade === 'ok')).toBe(true)
  })

  test('another ayah of one word, said in place of the text, is not taken for a noise', () => {
    const ayah = tokens([67, 1], [67, 1])
    expect(recitalOf(followStretch(NOT_FOLLOWING, 'مدهامتان', ayah), ayah).extras.length + recitalOf(followStretch(NOT_FOLLOWING, 'مدهامتان', ayah), ayah).reached).toBeGreaterThan(0)
    for (const said of ['والعصر', 'طه', 'حم']) {
      expect(notInText(recitalOf(followStretch(NOT_FOLLOWING, said, ayah), ayah))).toHaveLength(1)
    }
    expect(recitalOf(followStretch(NOT_FOLLOWING, 'والمؤمنين', ayah), ayah)).toMatchObject({ extras: [], reached: 0 })
  })

  test('a word heard a little otherwise is unclear, as the model at speed hears many; another word is wrong', () => {
    const ayah = tokens([2, 2], [2, 3])
    const recital = gradeRecital(ayah, heard('ذلك الكتاب لا ريب فيه هدى للمتقين الذين تومنون بالغيب ويقيمون الصلاة ومما رزقناهم ينفقون'))
    expect(recital.grades[ayah.indexOf('يومنون')]).toBe('unclear')
    expect(recital.heardAs[ayah.indexOf('يومنون')]).toBe('تومنون')

    // The "و" left off, as the model hears "وما" said fast; a word unlike the text's.
    const mulkSaid = gradeRecital(mulk, heard('تبارك الذي بيده الملك هو على كل شيء قدير'))
    expect(mulkSaid.grades[4]).toBe('unclear')
    // A word's end swallowed, said fast, and a word heard as two: "في" for "فيه", "ما كفن" for "ماكثين".
    const kahf = tokens([18, 2], [18, 3])
    const fast = gradeRecital(kahf, heard('قيما لينذر بأسا شديدا من لدنه ويبشر المؤمنين الذين يعملون الصالحات أن لهم أجرا حسنا ما كفن في أبدا'))
    expect(fast.grades.slice(-3)).toEqual(['unclear', 'unclear', 'ok'])
    expect(fast.heardAs.slice(-3, -1)).toEqual(['ما كفن', 'في'])
    expect(fast.extra).toBe(0)
    const swapped = gradeRecital(mulk, heard('تبارك الذي بيده الملك وهو على كل شيء غفور الذي خلق الموت والحياة'))
    expect(swapped.grades[8]).toBe('wrong')
    expect(swapped.heardAs[8]).toBe('غفور')
  })

  test('a word the model was not sure of is unclear: not a mistake, and not right either', () => {
    const ayah = tokens([2, 7], [2, 7])
    // As the model heard a reciter's 2:7, unsure of "قلبيه" and the "على" it heard for "وعلى".
    const unsure = gradeRecital(ayah, heard('ختم الله على قلبيه؟ وعلى سمعهم على؟ أبصارهم غشاوة ولهم عذاب عظيم'))
    expect(tally(unsure)).toMatchObject({ unclear: 2, wrong: 0, missed: 0 })
    expect(unsure.grades[3]).toBe('unclear')
    expect(unsure.heardAs[3]).toBe('قلبيه')
    const sure = gradeRecital(ayah, heard('قتل الله على قلوبهم وعلى سمعهم وعلى أبصارهم غشاوة ولهم عذاب عظيم'))
    expect(sure.grades[0]).toBe('wrong')
    expect(sure.heardAs[0]).toBe('قتل')
  })

  test('the mark of a word the model was not sure of stays on its token, joined vocatives too', () => {
    expect(reciteTokens('يا؟ أيها الناس؟')).toEqual(reciteTokens('يا أيها الناس').map(token => `${token}؟`))
    expect(reciteTokens('بسم الله')).toEqual(['بسم', 'الله'])
  })

  test('another ayah said in place of the next is heard, not passed over', () => {
    // As heard of a reciter who went from 2:10 to 2:14, then back to 2:11.
    const expected = tokens([2, 10], [2, 12])
    const said = 'في قلوبهم مرض فزادهم الله مرضا ولهم عذاب أليم بما كانوا يكذبون وإذا لقوا؟ الذين آمنوا قالوا آمنا وإذا؟ خلوا إلى شياطينهم'
    const wrong = gradeRecital(expected, heard(said))
    const runs = notInText(wrong)
    expect(runs.flatMap(run => run.words).length).toBeGreaterThanOrEqual(5)
    expect(tally(wrong).extra).toBeGreaterThanOrEqual(5)
    // No word of 2:11 is right but the "وإذا" both begin with.
    const next = tokens([2, 10], [2, 10]).length
    expect(wrong.grades.slice(next + 1).every(grade => grade !== 'ok')).toBe(true)

    // Not reached yet: what was said instead shows only as not in the text.
    expect(wrong.grades.slice(next + 1).every(grade => grade === undefined)).toBe(true)

    const corrected = gradeRecital(expected, heard(`${said} وإذا قيل لهم لا تفسدوا في الأرض قالوا إنما نحن مصلحون`))
    expect(notInText(corrected).length).toBeGreaterThanOrEqual(1)
    expect(tally(corrected)).toMatchObject({ wrong: 0, unclear: 0, missed: 0 })
  })

  test('an ayah left out is missed, and what is said after it followed', () => {
    const expected = tokens([67, 1], [67, 5])
    const said = [...tokens([67, 1], [67, 2]), ...tokens([67, 4], [67, 5])]
    const recital = gradeRecital(expected, said)
    const third = tokens([67, 1], [67, 2]).length
    const length = tokens([67, 3], [67, 3]).length
    expect(recital.grades.slice(third, third + length).every(grade => grade === 'missed')).toBe(true)
    expect(tally(recital)).toMatchObject({ ok: said.length, missed: length, wrong: 0, extra: 0 })
  })

  test('words misheard in a row, sounding like the text, are the model mishearing it, not another text', () => {
    const expected = tokens([2, 1], [2, 5])
    const said = reciteTokens('الم ذلك الكتاب لا ريب فيه هدى للمتقين الذين يؤمنون الغيب ويطيق المنصلات ومما رزقناهم ينفقون')
    const recital = gradeRecital(expected, said)
    expect(notInText(recital)).toEqual([])
    expect(recital.grades.slice(9, 12)).not.toContain('missed')
  })

  test('another ayah said and the reciter gone on: the one left out is missed, not heard wrong', () => {
    // 67:3 left out, 112:1 said in its place.
    const expected = tokens([67, 1], [67, 4])
    const said = [...tokens([67, 1], [67, 2]), ...reciteTokens('قل هو الله أحد الله الصمد'), ...tokens([67, 4], [67, 4])].join(' ')
    const recital = gradeRecital(expected, heard(said))
    const third = tokens([67, 1], [67, 2]).length
    const length = tokens([67, 3], [67, 3]).length
    expect(recital.grades.slice(third, third + length).every(grade => grade === 'missed')).toBe(true)
    expect(notInText(recital).flatMap(run => run.words)).toEqual(expect.arrayContaining(reciteTokens('قل هو الله أحد')))
    expect(tally(recital)).toMatchObject({ wrong: 0, unclear: 0 })
  })

  test('a phrase said again, going back to take a run at it, is not another text', () => {
    const recital = gradeRecital(mulk, heard('تبارك الذي بيده الملك تبارك الذي بيده الملك وهو على كل شيء قدير'))
    expect(notInText(recital)).toEqual([])
    expect(tally(recital)).toMatchObject({ wrong: 0, missed: 0, extra: 0 })

    // Said again and heard less well the second time, as of a reciter's 2:7.
    const ayah = tokens([2, 6], [2, 8])
    const again = gradeRecital(
      ayah,
      heard('إن الذين كفروا سواء عليهم أأنذرتهم أم لم تنذرهم لا يؤمنون ختم الله على قلوبهم وعلى سمعهم وعلى أبصارهم غشاوة ولهم عذاب عظيم الله على سمعه وعلى بصر معذاب عظيم ومن الناس'),
    )
    expect(notInText(again)).toEqual([])
  })

  test("the model's word for noise is not the reciter's, unless it is one of the words to recite", () => {
    expect(isNoise(heard('وَالْمُؤْمِنِينَ'), mulk)).toBe(true)
    expect(isNoise(heard('وَالْمُؤْمِنِينَ'), tokens([33, 35], [33, 35]))).toBe(false)
    expect(isNoise(heard('تبارك'), mulk)).toBe(false)
  })

  test('starting after the basmala of Al-Fatihah leaves it out; nothing said is wrong', () => {
    const fatihah = tokens([1, 1], [1, 7])
    const recital = gradeRecital(fatihah, heard('الحمد لله رب العالمين الرحمن الرحيم'))
    expect(recital.grades.slice(0, 4)).toEqual(['missed', 'missed', 'missed', 'missed'])
    expect(tally(recital)).toMatchObject({ ok: 6, wrong: 0 })

    const fewer = gradeRecital(fatihah, heard('الحمد لله رب العالمين'))
    expect(tally(fewer)).toMatchObject({ ok: 4, wrong: 0, missed: 4, extra: 0 })
  })

  test('a last word that could be a mistake or an extra counts as extra until more is heard', () => {
    const recital = gradeRecital(mulk, heard('تبارك الذي بيده كتاب'))
    expect(recital.reached).toBe(3)
    expect(recital.extra).toBe(1)
  })
})

describe('hearing a stretch again and again before its pause', () => {
  const words = (text: string) => reciteTokens(text)

  test('words two hearings agree on stay, though the model later drops them', () => {
    // As the model heard a reciter's Al-Fatihah, every 1.5 s.
    const text = { expected: tokens([1, 1], [1, 7]), from: 0 }
    let hearing = NO_HEARING
    for (const heard of [
      'بسم الله الرحمن',
      'بسم الله الرحمن الرحيم الحمد',
      'بسم الله الرحمن الرحيم الحمد لله رب العالمين',
      'بسم الله الرحمن الرحيم الحمد لله رب العالمين الرحمن الرحيم',
      'الله الرحمن الرحيم مالك يوم الدين',
      'الله الرحمن الرحيم مالك يوم الدين إياك نعبد وإياك نستعين',
    ]) {
      hearing = hearAgain(hearing, words(heard), text)
    }
    expect(hearing.settled.join(' ')).toBe(words('بسم الله الرحمن الرحيم الحمد لله رب العالمين الرحمن الرحيم مالك يوم الدين').join(' '))
    // And the hearing at the pause goes on from them too.
    expect(afterSettled(hearing.settled, words('الله الرحمن الرحيم مالك يوم الدين إياك نعبد وإياك نستعين'), text).join(' ')).toBe(
      words('بسم الله الرحمن الرحيم الحمد لله رب العالمين الرحمن الرحيم مالك يوم الدين إياك نعبد وإياك نستعين').join(' '),
    )
  })

  test('words heard once stay, if the next hearing goes on after them', () => {
    const text = { expected: tokens([1, 1], [1, 7]), from: 0 }
    let hearing = hearAgain(NO_HEARING, words('بسم الله'), text)
    hearing = hearAgain(hearing, words('بسم الله الرحمن الرحيم'), text)
    hearing = hearAgain(hearing, words('الحمد'), text)
    expect(hearing.last).toEqual(words('بسم الله الرحمن الرحيم الحمد'))
    // But a hearing that hears them otherwise is taken.
    hearing = hearAgain(hearAgain(NO_HEARING, words('بسم الله الرحمن الرحيم الحمد'), text), words('بسم الله الرحمن الرحيم الحمد لله رب'), text)
    hearing = hearAgain(hearing, words('الرحيم الحمد لله رب العالمين'), text)
    expect(hearing.last).toEqual(words('بسم الله الرحمن الرحيم الحمد لله رب العالمين'))
  })

  test('a hearing that has it all goes on from the right one of a repeated phrase', () => {
    const settled = words('بسم الله الرحمن الرحيم الحمد لله رب العالمين الرحمن الرحيم')
    const heard = words('بسم الله الرحمن الرحيم الحمد لله رب العالمين الرحمن الرحيم مالك يوم الدين')
    expect(afterSettled(settled, heard).slice(settled.length)).toEqual(words('مالك يوم الدين'))
  })

  test('at the pause, the careful hearing stands; settled words only give it the start it dropped', () => {
    const fatihah = { expected: tokens([1, 1], [1, 7]), from: 0 }
    const settled = words('بسم الله الرحمن الرحيم الحمد لله رب العالمين')
    expect(withStart(settled, words('الحمد لله رب العالمين'), fatihah)).toEqual(settled)

    // As heard of a reciter's Al-Baqarah: the quick hearings settled on words heard
    // wrong, and went on past where the stretch was cut.
    const baqarah = tokens([2, 14], [2, 16])
    const text = { expected: baqarah, from: baqarah.indexOf('مستهزيون') }
    const heard = words('المستهزئون الله يستهزئ بهم ويمدهم في طغيانهم يعمهون')
    expect(withStart(words('والمستزيون المستزيون الله يستزي بهم ويمد في طغيانهم يعمهون'), heard, text)).toEqual(heard)
    const ayah8 = { expected: tokens([2, 8], [2, 9]), from: 0 }
    const cut = words('ومن الناس من يقول آمنا بالله وباليوم الآخر وما هم بمؤمنين')
    expect(withStart(words('ومن الناس من يقول امن بالله باليوم الاخر وما هم بمومنين يخادعون الله والذين امنوا'), cut, ayah8)).toEqual(cut)

    // Nothing made out at the pause: what was settled stands.
    expect(withStart(settled, [], fatihah)).toEqual(settled)
  })

  test('the last word heard waits, unless it is settled', () => {
    let hearing = hearAgain(NO_HEARING, words('تبارك الذي بيده'))
    expect(hearingSoFar(hearing)).toEqual(words('تبارك الذي'))
    hearing = hearAgain(hearing, words('تبارك الذي بيده الم'))
    expect(hearingSoFar(hearing)).toEqual(words('تبارك الذي بيده'))
  })
})

describe('stretches heard one after another', () => {
  const words = (text: string) => reciteTokens(text)

  test('what a cut without a pause hears twice is heard once', () => {
    expect(afterLast(words('قالوا إنما نحن'), words('نحن مصلحون ألا إنهم'))).toEqual(words('مصلحون ألا إنهم'))
    expect(afterLast(words('أولئك الذين اشتروا الضلالة'), words('لة؟ بالهدى فما ربحت'))).toEqual(words('لة؟ بالهدى فما ربحت'))
    expect(afterLast(words('اشتروا الضلالة بالهدى'), words('دى؟ بالهدى فما ربحت'))).toEqual(words('فما ربحت'))
    // After a pause, nothing is heard twice.
    expect(afterLast(words('ولهم عذاب عظيم'), words('ومن الناس'))).toEqual(words('ومن الناس'))
    // Heard only part way into what the two share, or after a word cut off at the start.
    expect(afterLast(words('فطور ثم ارجع البصر كرتين'), words('ثم ارجع'))).toEqual([])
    expect(afterLast(words('أحسن عملا وهو العزيز الغفور'), words('ويوم؟ أحسن عملا وهو العزيز الغفور الذي خلق'))).toEqual(words('الذي خلق'))
  })

  const text = tokens([67, 1], [67, 3])

  test('the last words before a cut need a careful hearing across the cut', () => {
    let following = followSoFar(NOT_FOLLOWING, 'تبارك الذي بيده الملك وهو على كل شيء قدير', text)
    following = followSoFar(following, 'تبارك الذي بيده الملك وهو على كل شيء قدير الذي خلق الموت والحياة ليبلوكم', text)
    const cut = 'تبارك الذي بيده الملك وهو على كل شيء'
    expect(recitalOf(followStretch(following, cut, text), text).grades[8]).toBeUndefined()
    expect(recitalOf(followEnd(following, text), text).reached).toBe(0)
    expect(recitalOf(followStretch(following, '', text), text).reached).toBe(0)
    const overlap = 'تبارك الذي بيده الملك وهو على كل شيء قدير الذي خلق الموت والحياة ليبلوكم'
    expect(recitalOf(followStretch(following, cut, text, undefined, [], overlap + '؟'), text).grades[13]).toBe('unclear')
    following = followStretch(following, cut, text, undefined, [], overlap)
    expect(following.heard.flat()).toEqual(words('تبارك الذي بيده الملك وهو على كل شيء قدير الذي خلق الموت والحياة ليبلوكم'))
  })

  test('only a second careful hearing can restore the start of a repeated phrase', () => {
    const own = tokens([78, 4], [78, 7])
    const first = followStretch(NOT_FOLLOWING, 'كلا سيعلمون', own)
    const more = 'كلا سيعلمون ثم كلا سيعلمون ألم نجعل الأرض مهادا'
    const going = followSoFar(followSoFar(first, '… ' + more, own), '… ' + more, own)
    const cut = '… ألم؟ نجعل الأرض مهادا والجبال أوتادا'
    expect(recitalOf(followStretch(going, cut, own), own).heldAt).toBe(2)
    const checked = recitalOf(followStretch(going, cut, own, undefined, [], more), own)
    expect(checked.heldAt).toBeUndefined()
    // The two careful hearings now bracket the exact but doubtful ألم.
    expect(checked.grades.slice(2, 6)).toEqual(['ok', 'ok', 'ok', 'ok'])
  })

  test('a single mistake between sure words is graded only at the pause', () => {
    const said = 'تبارك الذي بيده الملك وهو على كل شيء قدير الذي خلق الموت والحياة ليبلوكم أيكم أحسن عملا وهو العزيز الغفور'
    const stretch = followStretch(NOT_FOLLOWING, said, text)
    const going = followSoFar(followSoFar(stretch, 'الذي خلق سبع جبال طباقا ما ترى', text), 'الذي خلق سبع جبال طباقا ما ترى في', text)
    const next = tokens([67, 1], [67, 2]).length
    expect(recitalOf(going, text).grades.slice(next, next + 6)).toEqual(['ok', 'ok', 'ok', 'unclear', 'ok', 'ok'])
    const paused = followStretch(going, 'الذي خلق سبع جبال طباقا ما ترى في خلق الرحمن', text)
    expect(recitalOf(paused, text).grades.slice(next + 3, next + 5)).toEqual(['wrong', 'ok'])
    expect(recitalOf(paused, text)).toMatchObject({ heldAt: undefined, reached: next + 10 })
  })

  test('of a stretch going on, a last word the model was not sure of does not show yet: it may be the next word guessed', () => {
    const stretch = followStretch(NOT_FOLLOWING, 'تبارك الذي بيده الملك وهو على كل شيء قدير', text)
    const next = tokens([67, 1], [67, 1]).length
    // From the start of a word, the model writes the word that comes next, unsure of it.
    const guessed = followSoFar(stretch, 'الذي خلق؟', text)
    expect(recitalOf(guessed, text).grades[next + 1]).toBeUndefined()
    // Heard surely, or with words after it, it shows.
    expect(recitalOf(followSoFar(guessed, 'الذي خلق', text), text).grades.slice(next, next + 2)).toEqual(['ok', 'ok'])
    expect(recitalOf(followSoFar(guessed, 'الذي خلق؟ الموت', text), text).grades.slice(next, next + 3)).toEqual(['ok', 'unclear', 'ok'])
  })
})

describe('a recital waits at the first word missed', () => {
  const text = tokens([67, 1], [67, 5])
  const at = (ayah: number) => tokens([67, 1], [67, ayah - 1]).length
  const after = (...stretches: string[][]) => stretches.reduce((following, one) => followStretch(following, one.join(' '), text), NOT_FOLLOWING)
  const seen = (following: ReturnType<typeof after>) => {
    const { grades, heldAt } = recitalOf(following, text)

    return { heldAt, shown: grades.filter((grade, i) => grade !== undefined && i !== heldAt).length }
  }

  test('hearing a longer preview of the same opening does not supply a skipped ayah', () => {
    const own = tokens([78, 4], [78, 6])
    const first = followSoFar(NOT_FOLLOWING, 'كلا سيعلمون', own)
    const same = followSoFar(first, 'كلا سيعلمون', own)
    const preview = followSoFar(same, 'كلا سيعلمون ألم نجعل الأرض', own)
    expect(recitalOf(preview, own).reached).toBe(2)
  })

  test('one omission between merged and shortened words keeps its own grade', () => {
    const own = reciteTokens('قالوا إنهم في البلاد من بعدهم وهم لا يعلمون')
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'قالوا إنهم فالبلاد؟ بعدم؟ وهم لا يعلمون', own), own)
    expect(r.heldAt).toBeUndefined()
    expect(r.grades.slice(2)).toEqual(['unclear', 'unclear', 'missed', 'unclear', 'ok', 'ok', 'ok'])
  })

  test('a duplicate or a short stray beside a shifted boundary does not stop the next words', () => {
    const own = reciteTokens('من تفاوت فارجع البصر هل ترى من فطور')
    for (const run of ['ملتها؟ ملتها؟', 'في؟ ملتها؟']) {
      const r = recitalOf(followStretch(NOT_FOLLOWING, `من تفاوت فارجع البصر ${run} من فطور`, own), own)
      expect(r.heldAt).toBeUndefined()
      expect(r.grades.slice(4)).toEqual(['unclear', 'unclear', 'ok', 'ok'])
    }
  })

  test('a regrouping or a single doubtful match cannot bridge a gap', () => {
    for (const [text, said] of [
      ['من دون الله ما لا يملك لهم رزقا من السماوات', 'من دون الله يمل؟ لهم رزقا من السماوات'],
      ['إذ يختصمون أن يوحى إلي إلا أنما أنا نذير مبين', 'إذ يختصمون أن إلي؟ أنما أنا نذير مبين'],
      ['بني إسرائيل ولو نزلناه على بعض الأعجمين فقرأه عليهم ما كانوا به مؤمنين', 'بني إسرائيل ولو علي ما كانوا به مؤمنين'],
      ['ألا إن لله من في السماوات ومن في الأرض وما يتبع', 'ألا إن لله من؟ في الأرض وما يتبع'],
    ] as const) {
      const own = reciteTokens(text)
      const r = recitalOf(followStretch(NOT_FOLLOWING, said, own), own)
      expect(r.heldAt).toBe(3)
      expect(r.grades[3]).toBe('missed')
      expect(r.grades.slice(4).every(g => !g)).toBe(true)
    }
  })

  test('letters locate the gap before a shared word followed by a repeated ending', () => {
    const own = reciteTokens('سبيل الطاغوت فقاتلوا أولياء الشيطان إن كيد الشيطان كان ضعيفا ألم تر')
    const said = 'سبيل الطاغوت فقاتلوا ولياء؟ قطاليط؟ إن كان ضعيفا ألم تر'
    const r = recitalOf(followStretch(NOT_FOLLOWING, said, own), own)
    expect(r.heldAt).toBe(4)
    expect(r.grades[4]).toBe('missed')
    expect(r.grades.slice(5).every(g => !g)).toBe(true)
  })

  test('a repeated opening followed by the whole ayah is a restart', () => {
    const own = tokens([64, 13], [64, 13])
    const first = followStretch(NOT_FOLLOWING, 'الله لا إله إلا', own)
    const r = recitalOf(followStretch(first, own.join(' '), own), own)
    expect(r.heldAt).toBeUndefined()
    expect(r.reached).toBe(own.length)
  })

  test('a shifted word boundary with changed letters is unclear on both sides', () => {
    const own = reciteTokens('من تفاوت فارجع البصر هل ترى من فطور')
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'من تفاوت فارجع البصر ملتها؟ من فطور', own), own)
    expect(r.heldAt).toBeUndefined()
    expect(r.grades.slice(4)).toEqual(['unclear', 'unclear', 'ok', 'ok'])
  })

  test('a similar ending stays open for the next careful hearing', () => {
    const own = tokens([78, 4], [78, 6])
    const first = followStretch(NOT_FOLLOWING, 'كلا؟ تعلمون أمك لسيعلمون؟', own)
    expect(first.stops).toBe(0)
    const r = recitalOf(followStretch(first, 'ألم نجعل الأرض مهادا', own), own)
    expect(r.heldAt).toBeUndefined()
    expect(r.grades.slice(-4)).toEqual(['ok', 'ok', 'ok', 'ok'])
    expect(r.grades.slice(1, 5)).not.toContain('ok')
  })

  test('the start of a garbled run needs no preceding match', () => {
    const own = reciteTokens('أبوابا وسيرت الجبال فكانت سرابا إن جهنم')
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'ترابا وزيرا؟ الجبال فكانت رابا؟ إن جهنم', own), own)
    expect(r.heldAt).toBeUndefined()
    expect(r.grades.slice(0, 3)).toEqual(['unclear', 'unclear', 'ok'])
    expect(r.grades.slice(-2)).toEqual(['ok', 'ok'])
  })

  test('a nearer ayah with the same opening is another text', () => {
    const own = tokens([70, 23], [70, 23])
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'الذين هم عن صلاتهم ساهون', own), own)
    expect(r.heldAt).toBe(2)
    expect(r.extra).toBeGreaterThan(0)
    expect(r.grades.slice(3).every(g => !g)).toBe(true)
  })

  test('the longer matching ending identifies the gap before a repeated phrase', () => {
    const own = reciteTokens('وبينه عداوة كأنه ولي حميم وما يلقاها إلا الذين صبروا وما يلقاها إلا')
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'وبينه عداوة كأنه ولذين صبروا وما يلقاها إلا', own), own)
    expect(r.heldAt).toBe(3)
    expect(r.grades[3]).toBe('missed')
    expect(r.grades.slice(4).every(g => !g)).toBe(true)
  })

  test('a repeated opening by itself cannot bridge a gap in a preview', () => {
    const own = tokens([78, 9], [78, 11])
    for (const line of ['وجعلنا نومكم لباسا وجعلنا', 'وجعلنا نومكم لباسا وجعلنا نومكم لباسا؟ وجعلنا النهار معا']) {
      const preview = recitalOf(followSoFar(NOT_FOLLOWING, line, own), own)
      expect(preview.reached).toBe(2)
    }
  })

  test('a sure word further on and its doubtful neighbour still leave a gap', () => {
    const own = tokens([78, 9], [78, 11])
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'وجعلنا نوم؟ النهار معجا؟', own), own)
    expect(r.heldAt).toBe(2)
    expect(r.grades[2]).toBe('missed')
    expect(r.grades.slice(3).every(g => g === undefined)).toBe(true)
  })

  test('two doubtful sounds after a long matching run need more evidence to count as another text', () => {
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'تبارك الذي بيده الملك وهو على كل أنتم؟ ناما؟', text), text)
    expect(r.heldAt).toBeUndefined()
  })

  test('two unrelated words between matches still stop the recital when both are doubtful', () => {
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'تبارك الذي نومكم؟ سباتا؟ وهو على كل شيء قدير', text), text)
    expect(r.heldAt).toBe(2)
    expect(r.extra).toBe(2)
    expect(r.grades.slice(3).every(g => g === undefined)).toBe(true)
  })

  test('a shared opening does not excuse the different ending of another ayah', () => {
    const own = tokens([78, 9], [78, 9])
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'وجعلنا الليل؟ لباسا', own), own)
    expect(r.heldAt).toBe(1)
    expect(r.extra).toBe(2)
    expect(r.grades[2]).toBeUndefined()
  })

  test('a merged run with evidence between the matches is unclear, and the next ayah still counts', () => {
    const line = 'تبارك الذي يده؟ الملكوه على كل شيء قدير الذي خلق الموت والحياة'
    const r = recitalOf(followStretch(NOT_FOLLOWING, line, text), text)
    expect(r.heldAt).toBeUndefined()
    expect(r.grades.slice(2, 5)).toEqual(['unclear', 'unclear', 'unclear'])
    expect(r.grades.slice(5, 13)).toEqual(Array(8).fill('ok'))
    expect(notInText(r)).toEqual([])
  })

  test('a word written exactly with doubt needs sure neighbours in the careful hearing', () => {
    const line = 'تبارك الذي بيده؟ الملك وهو'
    const preview = followSoFar(NOT_FOLLOWING, line, text)
    expect(recitalOf(preview, text).grades[2]).toBe('unclear')
    expect(recitalOf(followStretch(preview, 'تبارك الذي بيده؟', text), text).grades[2]).toBe('unclear')
    expect(recitalOf(followStretch(preview, line, text), text).grades[2]).toBe('ok')
    expect(recitalOf(followStretch(preview, 'تبارك الذي بيد؟ الملك وهو', text), text).grades[2]).toBe('unclear')
  })

  test('a correct but uncertain next word does not bury a single mistake', () => {
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'تبارك الذي عنده الملك؟ وهو على كل شيء قدير', text), text)
    expect(r.heldAt).toBeUndefined()
    expect(r.grades.slice(2, 5)).toEqual(['wrong', 'unclear', 'ok'])
  })

  test('a word missing its neighbours is not a garbled phrase', () => {
    const r = recitalOf(followStretch(NOT_FOLLOWING, 'تبارك الذي وهو؟ على كل شيء قدير', text), text)
    expect(r.heldAt).toBe(2)
    expect(r.grades[2]).toBe('missed')
    expect(r.grades.slice(3).every(g => g === undefined)).toBe(true)
    const own = tokens([78, 17], [78, 18])
    expect(recitalOf(followStretch(NOT_FOLLOWING, 'إن يوم الفصل جميقاتا؟ يوم ينفخ في الصور', own), own).grades[3]).toBe('missed')
  })

  test('one mishearing does not hide the sure words after it, even before the pause', () => {
    for (const word of ['عنده', 'عنده؟', '']) {
      const said = `تبارك الذي ${word} الملك وهو على`
      const early = followSoFar(NOT_FOLLOWING, said, text)
      expect(recitalOf(early, text).grades.slice(2, 6)).toEqual([word ? 'unclear' : undefined, 'ok', 'ok', 'ok'])
      const careful = recitalOf(followStretch(early, said, text), text)
      expect(careful.grades.slice(2, 6)).toEqual([!word ? 'missed' : word.endsWith('؟') ? 'unclear' : 'wrong', 'ok', 'ok', 'ok'])
      expect(careful.heldAt).toBeUndefined()
      expect(recitalOf(followStretch(early, text.slice(0, 6).join(' '), text), text).grades[2]).toBe('ok')
    }
  })

  test('a later matching preview can correct an uncertain guess without grading it', () => {
    const own = tokens([67, 4], [67, 4])
    let f = NOT_FOLLOWING
    for (const preview of ['ثم ارتع؟ المخاكر؟', 'ثم ارتع؟ البخار؟ كرتين', 'ثم ارتع؟ البصى؟ كرتين ينقى؟', 'ثم ارجع؟ البصى كرتين ينقلب إليك؟', 'ثم ارجع؟ البصر كرتين ينقلب إليك البصر']) {
      f = followSoFar(f, preview, own)
    }
    expect(recitalOf(f, own).grades.slice(0, 5)).toEqual(['ok', 'unclear', 'ok', 'ok', 'ok'])
    expect(recitalOf(followEnd(f, own), own).reached).toBe(0)
  })

  test('a doubtful different word cannot release an established stop', () => {
    const skip = after([...text.slice(0, 4), ...text.slice(6, 9)])
    const more = 'عنده؟ على كل شيء قدير'
    expect(seen(followSoFar(skip, more, text))).toEqual({ heldAt: 4, shown: 4 })
    expect(seen(followStretch(skip, more, text))).toEqual({ heldAt: 4, shown: 4 })
  })

  test('after a gap, even one remaining missed word must be said or shown', () => {
    const skip = after([...text.slice(0, 3), ...text.slice(5, 10)])
    expect(seen(skip)).toEqual({ heldAt: 3, shown: 3 })
    const more = text.slice(4, 10).join(' ')
    expect(seen(followSoFar(skip, more, text))).toEqual({ heldAt: 3, shown: 3 })
    expect(seen(followStretch(skip, more, text))).toEqual({ heldAt: 3, shown: 3 })
    const corrected = followStretch(skip, text.slice(3, 10).join(' '), text)
    expect(seen(corrected)).toEqual({ heldAt: undefined, shown: 10 })
  })

  test('a slightly shortened opening formula is not another ayah or credit for the text', () => {
    for (const opening of ['أعوذ بالله من الشيطان الرجم', 'بسم الله الرحمن الرحم', 'بعروف؟ الله من الشيطان الحكيم']) {
      const start = after(reciteTokens(opening))
      expect(recitalOf(start, text)).toMatchObject({ reached: 0, heldAt: undefined, extras: [] })
      expect(recitalOf(followStretch(start, 'تبارك الذي', text), text).grades.slice(0, 2)).toEqual(['ok', 'ok'])
    }
    expect(seen(after(reciteTokens('قل أعوذ برب الناس')))).toEqual({ heldAt: 0, shown: 0 })
    const own = tokens([1, 1], [1, 2])
    expect(recitalOf(followStretch(NOT_FOLLOWING, 'بسم الله الرحمن الرحم', own), own).grades[3]).toBe('unclear')
  })

  test('successive previews of the opening cannot displace the first word', () => {
    let f = NOT_FOLLOWING
    for (const heard of ['أعوذ', 'أعوذ؟ بالله', 'أعوذ بالله من الشيطان الرجيم', 'بسم الله الرحمن الرحيم', 'تبارك الذي']) {
      f = followSoFar(f, heard, text)
    }
    expect(seen(f)).toEqual({ heldAt: undefined, shown: 2 })
    const start = followStretch(f, 'بالله؟ من الشيطان الرجيم بسم الله الرحمن الرحيم', text)
    expect(seen(start)).toEqual({ heldAt: undefined, shown: 2 })
    expect(recitalOf(followEnd(start, text), text).reached).toBe(0)
    expect(seen(followStretch(start, '… تبارك الذي بيده', text))).toEqual({ heldAt: undefined, shown: 3 })
  })

  test('a repeated ending does not disguise a long jump as a single mistake', () => {
    const expected = tokens([27, 39], [27, 40])
    const said = 'قال عفريت من عنده علم من الكتاب أنا آتيك به قبل'
    const early = followSoFar(NOT_FOLLOWING, said, expected)
    expect(recitalOf(early, expected).reached).toBe(3)
    const r = recitalOf(followStretch(early, said, expected), expected)
    expect(r.heldAt).toBe(3)
    expect(r.grades[3]).toBe('missed')
    expect(r.grades.slice(4).every(g => g === undefined)).toBe(true)
  })

  test('a preview cannot cover a gap in the careful hearing', () => {
    const early = followSoFar(NOT_FOLLOWING, text.slice(0, 12).join(' '), text)
    const gap = [...text.slice(0, 5), ...text.slice(7, 12)].join(' ')
    expect(seen(followStretch(early, gap, text))).toEqual({ heldAt: 5, shown: 5 })
  })

  test('a one-word ayah left out still stops the recital', () => {
    const own = tokens([55, 1], [55, 4])
    const r = recitalOf(followStretch(NOT_FOLLOWING, own.slice(1).join(' '), own), own)
    expect(r.heldAt).toBe(0)
    expect(r.grades.slice(1).every(g => g === undefined)).toBe(true)
  })

  test('one word left out is marked, a longer gap stops the recital', () => {
    const word = [...text.slice(0, 5), ...text.slice(6, 20)]
    expect(seen(after(word))).toEqual({ heldAt: undefined, shown: 20 })
    expect(recitalOf(after(word), text).grades[5]).toBe('missed')
    const words = [...text.slice(0, 5), ...text.slice(9, 25)]
    expect(seen(after(words))).toEqual({ heldAt: 5, shown: 5 })
    const ayah = [...text.slice(0, at(2)), ...text.slice(at(3), at(4))]
    // Both ayahs begin "الذي خلق": that much was right, and what follows it was missed.
    expect(seen(after(ayah))).toEqual({ heldAt: at(2) + 2, shown: at(2) + 2 })
    // The same, whether the next ayah is said after a pause, or only its first words are.
    expect(seen(after(text.slice(0, at(2)), text.slice(at(3), at(4))))).toEqual({ heldAt: at(2) + 2, shown: at(2) + 2 })
    // Only a word said past the gap, before the pause.
    expect(seen(after([...text.slice(0, 4), text[8] as string]))).toEqual({ heldAt: 4, shown: 4 })
    expect(seen(after(text.slice(0, at(2)), text.slice(at(3), at(3) + 5)))).toEqual({ heldAt: at(2) + 2, shown: at(2) + 2 })
    // One mistake, not as many as the ayah has words.
    expect(tally(recitalOf(after(ayah), text))).toMatchObject({ ok: at(2) + 2, missed: 1, wrong: 0, extra: 0 })
  })

  test('before the pause, no word past the one missed shows either', () => {
    const going = followSoFar(NOT_FOLLOWING, [...text.slice(0, 5), ...text.slice(9, 20)].join(' '), text)
    expect(recitalOf(going, text).grades.findIndex(grade => grade === undefined)).toBe(5)
    expect(recitalOf(going, text).grades.filter(grade => grade !== undefined)).toHaveLength(5)
  })

  // From one ayah to another; what was heard, stretch by stretch, `shown` in sight from the second on.
  const recited = (from: [number, number], to: [number, number], stretches: string[], shown: number[] = []) => {
    const text = tokens(from, to)
    const isFree = (i: number) => shown.includes(i)
    const following = stretches.reduce((following, one, i) => followStretch(following, one, text, i > 0 ? isFree : undefined), NOT_FOLLOWING)

    return { ...recitalOf(following, text, isFree), whole: text.length }
  }

  test('a word shown is passed over, though the next is the one before it, or begins the basmala', () => {
    const same = recited([55, 60], [55, 60], ['هل جزاء الإحسان الإحسان', 'الإحسان'], [3])
    expect(same).toMatchObject({ reached: same.whole, heldAt: undefined })
    const basmala = recited([27, 30], [27, 30], ['إنه من سليمان بسم الله الرحمن الرحيم', 'بسم الله الرحمن الرحيم'], [3])
    expect(basmala).toMatchObject({ reached: basmala.whole, heldAt: undefined })
    expect(basmala.grades[3]).toBe('missed')
  })

  test('an ayah shown, short or long, is passed over to the next', () => {
    const upTo = (surah: number, ayah: number) => tokens([surah, ayah], [surah, ayah]).map((_, i) => i)
    const short = recited([107, 3], [107, 4], ['', 'فويل للمصلين'], upTo(107, 3))
    expect(short).toMatchObject({ reached: short.whole, heldAt: undefined })
    const next = tokens([2, 283], [2, 283]).slice(0, 9)
    const long = recited([2, 282], [2, 283], ['', next.join(' ')], upTo(2, 282))
    expect(long.reached).toBe(upTo(2, 282).length + next.length)
    expect(long.grades.slice(upTo(2, 282).length, long.reached).every(grade => grade === 'ok')).toBe(true)
  })

  test('past the end of what is recited, there is nothing to wait at', () => {
    expect(recited([112, 1], [112, 1], ['قل هو الله أحد الله الصمد'])).toMatchObject({ reached: 4, heldAt: undefined })
  })

  test('another ayah said while waited at shows too, once', () => {
    const { extras, heldAt } = recited([112, 1], [112, 1], ['قل أحد', 'والعصر', 'والعصر'])
    expect(heldAt).toBe(1)
    expect(extras.map(run => run.words.join(' '))).toEqual(['والعصر'])
    const went = recited([112, 1], [112, 1], ['قل أحد', 'والعصر', 'هو الله أحد'])
    expect(went).toMatchObject({ reached: 4, heldAt: undefined })
    expect(went.extras).toHaveLength(1)
    // With a word of it that is the text's too.
    expect(recited([112, 1], [112, 1], ['قل أحد', 'إذا جاء نصر الله والفتح', 'هو الله أحد']).extras).toHaveLength(1)
  })

  test('gone on past the last ayah chosen, that ayah is judged on its own words', () => {
    // The ayah alone, with what comes after it, as the app gives it.
    const only = (surah: number, ayah: number, ...said: string[]) => {
      const own = tokens([surah, ayah], [surah, ayah])
      const after = index.after({ surah, ayah })
      const following = said.reduce((following, one) => followStretch(following, one, own, undefined, after), NOT_FOLLOWING)

      return { ...recitalOf(following, own, undefined, after), whole: own.length }
    }
    // Its last word, left out, is not the one a later ayah ends with.
    expect(only(112, 1, 'قل هو الله الله الصمد لم يلد ولم يولد ولم يكن له كفوا أحد')).toMatchObject({ reached: 3, heldAt: 3 })
    for (const [surah, ayah] of [[37, 38], [40, 64], [112, 1], [113, 5]] as const) {
      const own = tokens([surah, ayah], [surah, ayah])
      const went = only(surah, ayah, [...own, ...index.after({ surah, ayah }).slice(0, 14)].join(' '))
      expect(went).toMatchObject({ reached: went.whole, heldAt: undefined, extras: [] })
      expect(went.grades.every(grade => grade === 'ok')).toBe(true)
    }
    // Begun again after a pause, it is not gone past, though a later ayah begins, or goes on, as it does.
    for (const [surah, ayah] of [[55, 47], [55, 63], [37, 165]] as const) {
      const own = tokens([surah, ayah], [surah, ayah])
      const begun = own.slice(0, 2).join(' ')
      expect(only(surah, ayah, begun, begun, own.join(' '))).toMatchObject({ reached: own.length, heldAt: undefined, extras: [] })
    }
    // Another ayah is another one, though the text has it further on.
    expect(only(112, 1, 'قل أحد', 'قل أعوذ برب الفلق', 'هو الله أحد').extras).toHaveLength(1)
    expect(only(112, 1, 'قل هو الله أحد قل أعوذ برب الفلق').extras).toHaveLength(1)
    expect(only(112, 1, 'قل هو الله أحد والعصر الله الصمد').extras.map(run => run.words)).toEqual([['والعصر']])
    // Back to the ayah before, which begins as the next does; or over the next, to the one after.
    expect(only(113, 4, 'ومن شر النفاثات في العقد ومن شر غاسق إذا وقب').extras).toHaveLength(1)
    expect(only(112, 1, 'قل هو الله أحد لم يلد ولم يولد').extras).toHaveLength(1)
    // A word of what follows heard as two is no mistake in what was to be said.
    const split = only(37, 38, 'إنكم لذائقو العذاب الأليم و ما تجزون إلا ما كنتم تعملون')
    expect(split).toMatchObject({ reached: split.whole, heldAt: undefined, extras: [] })
  })

  test('a word on its own after an ayah shown is heard', () => {
    const shown = tokens([2, 5], [2, 5]).map((_, i) => i)
    const rest = tokens([2, 6], [2, 6])
    const went = recited([2, 5], [2, 6], ['', 'إن', rest.slice(1).join(' ')], shown)
    expect(went).toMatchObject({ reached: went.whole, heldAt: undefined })
    expect(went.grades.slice(shown.length).every(grade => grade === 'ok')).toBe(true)
  })

  test('a long recital after a stop is followed as fast as one without', { timeout: 30_000 }, () => {
    const text = tokens([2, 1], [2, 200])
    const upTo = (start: Following, from: number) => {
      let following = start
      for (let i = from; i < 1600; i += 40) {
        following = followStretch(following, text.slice(i, Math.min(i + 40, 1600)).join(' ').replace('بالغيب', 'وبالغيب؟'), text)
      }

      return following
    }
    const took = (following: Following) => {
      const started = performance.now()
      expect(recitalOf(following, text).reached).toBe(1600)

      return performance.now() - started
    }
    const stopped = followStretch(NOT_FOLLOWING, [...text.slice(0, 4), ...text.slice(6, 12)].join(' '), text)
    expect(stopped.isHeld).toBe(true)
    // It took tens of times as long: whatever the machine, not near that.
    expect(took(upTo(stopped, 4))).toBeLessThan(took(upTo(NOT_FOLLOWING, 0)) * 5 + 50)
  })

  test('said, from the word itself or from before it, the recital goes on; the mistake stays one', () => {
    const missed = [...text.slice(0, at(2) + 3), ...text.slice(at(2) + 6, at(3))]
    const held = at(2) + 3
    for (const from of [held, held - 1, held - 2, at(2), 0]) {
      const went = after(missed, text.slice(from, at(3)))
      expect(seen(went)).toEqual({ heldAt: undefined, shown: at(3) })
      expect(tally(recitalOf(went, text))).toMatchObject({ ok: at(3) - 1, missed: 1, wrong: 0, extra: 0 })
    }
    // Come to in pieces: the ayah begun again, a pause, then the rest.
    expect(seen(after(missed, text.slice(at(2), held), text.slice(held, at(3))))).toEqual({ heldAt: undefined, shown: at(3) })
    // The word alone, then the rest.
    expect(seen(after(missed, [text[held] as string], text.slice(held + 1, at(3))))).toEqual({ heldAt: undefined, shown: at(3) })
  })

  test('going on without it, or saying another ayah, does not get past it', () => {
    const missed = [...text.slice(0, at(2)), ...text.slice(at(3), at(4))]
    expect(seen(after(missed, text.slice(at(4), at(5))))).toEqual({ heldAt: at(2) + 2, shown: at(2) + 2 })
    expect(seen(after(missed, reciteTokens('قل أعوذ برب الناس ملك الناس')))).toEqual({ heldAt: at(2) + 2, shown: at(2) + 2 })
    expect(after(missed, text.slice(at(4), at(5))).stops).toBe(2)
    expect(seen(after(missed, text.slice(at(4), at(5)), text.slice(at(2), at(4))))).toEqual({ heldAt: undefined, shown: at(4) })
  })

  test('a word said wrong stays wrong, without stopping the recital', () => {
    const wrong = [...text.slice(0, 8), 'غفور', ...text.slice(9, 14)]
    expect(seen(after(wrong))).toEqual({ heldAt: undefined, shown: 14 })
    expect(recitalOf(after(wrong), text).heardAs[8]).toBe('غفور')
    const right = after(wrong, text.slice(8, 14))
    expect(recitalOf(right, text).grades.slice(7, 11)).toEqual(['ok', 'wrong', 'ok', 'ok'])
    expect(seen(after([...text.slice(0, 8), `${text[8]}؟`, ...text.slice(9, 14)]))).toEqual({ heldAt: undefined, shown: 14 })
  })

  test('two gaps in a row are each waited at', () => {
    const first = after([...text.slice(0, 5), ...text.slice(7, 14)])
    const second = followStretch(first, [text[5], text[6], ...text.slice(9, 14)].join(' '), text)
    expect(seen(second)).toEqual({ heldAt: 7, shown: 7 })
    expect(tally(recitalOf(second, text))).toMatchObject({ missed: 2 })
  })

  test('a word shown to the reciter need not be said', () => {
    const missed = [...text.slice(0, 5), ...text.slice(7, 14)]
    const isFree = (i: number) => i === 5
    expect(recitalOf(after(missed), text, isFree).heldAt).toBeUndefined()
    const went = followStretch(after(missed), text.slice(6, 14).join(' '), text, isFree)
    expect(recitalOf(went, text, isFree)).toMatchObject({ heldAt: undefined, reached: 14 })
  })

  test('a word the careful hearing left out, that a quicker one had heard, is not clear, and does not stop the reciter', () => {
    const quick = followSoFar(NOT_FOLLOWING, text.slice(0, 14).join(' '), text)
    const went = followStretch(quick, [...text.slice(0, 5), ...text.slice(6, 14)].join(' '), text)
    expect(seen(went)).toEqual({ heldAt: undefined, shown: 14 })
    expect(recitalOf(went, text).grades[5]).toBe('unclear')
  })

  test('going back over words already gone past does not undo them, though they were garbled the first time', () => {
    const mulk = tokens([67, 1], [67, 3])
    const garbled = 'تبارك الذي بيده الملك وهو على كل شيء قدير الذي خلق المت ولحيا لبلوكم ايكم احسن عملا'
    const first = followStretch(NOT_FOLLOWING, garbled, mulk)
    const reached = recitalOf(first, mulk).reached
    expect(first.isHeld).toBe(false)
    // The ayah again, clearer, and on.
    const again = followStretch(first, 'الذي خلق الموت والحياة ليبلوكم أيكم أحسن عملا وهو العزيز الغفور', mulk)
    expect(recitalOf(again, mulk)).toMatchObject({ heldAt: undefined })
    expect(recitalOf(again, mulk).reached).toBeGreaterThan(reached)
    // Gone back, then an ayah left out: that is still stopped at.
    const skipped = followStretch(first, 'الذي خلق الموت والحياة ليبلوكم أيكم أحسن عملا ما ترى في خلق الرحمن من تفاوت', mulk)
    expect(recitalOf(skipped, mulk).heldAt).toBe(reached)
  })

  test('where each word was said in a stretch, for its ayah to be heard again', () => {
    const places = placesIn(text.slice(0, at(3)).join(' '), text, 0, at(3))
    expect(places.map(place => place.index)).toEqual(text.slice(0, at(3)).map((_, i) => i))
    expect(places[0]?.start).toBe(0)
    expect(places.at(-1)?.end).toBe(1)
  })
})

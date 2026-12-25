import { readFileSync } from 'node:fs'

import { describe, expect, test } from 'vitest'

import {
  DEFAULT_RECITER,
  findReciters,
  KNOWN_RECITERS,
  RECITERS,
  stepZoom,
  DEFAULT_SETTINGS,
  agentSettings,
  countPage,
  currentStreak,
  findSurah,
  foldArabic,
  migrateSettings,
  pageInfo,
  pageOfAyah,
  pageOfJuz,
  parseGoTo,
  stepAyah,
  tafsirOf,
  quarterLabel,
  spreadOf,
  toArabicDigits,
  toLatinDigits,
  turn,
  type QuranMeta,
  type Settings,
} from '../src/index.ts'

const meta = JSON.parse(
  readFileSync(new URL('../../../data/quran-meta.json', import.meta.url), 'utf8'),
) as QuranMeta

describe('go to', () => {
  const to = (input: string) => {
    const result = parseGoTo(input, meta)

    return result.ok ? result.to : result.error
  }

  test('a number is a page', () => {
    expect(to('50')).toEqual({ kind: 'page', page: 50 })
    expect(to(' 604 ')).toEqual({ kind: 'page', page: 604 })
    expect(to('٥٠')).toEqual({ kind: 'page', page: 50 })
    expect(to('0')).toBe('no-such-page')
    expect(to('605')).toBe('no-such-page')
  })

  test('surah:ayah, however it is written, goes to the page the ayah starts on', () => {
    const kursi = { kind: 'ayah', surah: 2, ayah: 255, page: 42 }
    expect(to('2:255')).toEqual(kursi)
    expect(to('2.255')).toEqual(kursi)
    expect(to('2 255')).toEqual(kursi)
    expect(to('٢:٢٥٥')).toEqual(kursi)
    expect(to('114:6')).toEqual({ kind: 'ayah', surah: 114, ayah: 6, page: 604 })
    expect(to('2:287')).toBe('no-such-ayah')
    expect(to('115:1')).toBe('no-such-ayah')
  })

  test('a juz goes to its first page', () => {
    expect(to('juz 2')).toEqual({ kind: 'juz', juz: 2, page: 22 })
    expect(to('جزء ٣٠')).toEqual({ kind: 'juz', juz: 30, page: 582 })
    expect(to('juz 31')).toBe('no-such-juz')
  })

  test('a surah by name, Arabic or transliterated, with or without an ayah', () => {
    expect(to('البقرة')).toEqual({ kind: 'surah', surah: 2, page: 2 })
    expect(to('سورة البقرة')).toEqual({ kind: 'surah', surah: 2, page: 2 })
    expect(to('baqara')).toEqual({ kind: 'surah', surah: 2, page: 2 })
    expect(to('Al-Baqarah 255')).toEqual({ kind: 'ayah', surah: 2, ayah: 255, page: 42 })
    expect(to('البقرة ٢٥٥')).toEqual({ kind: 'ayah', surah: 2, ayah: 255, page: 42 })
    expect(to('yasin')).toEqual({ kind: 'surah', surah: 36, page: 440 })
    expect(to('xyzzy')).toBe('not-understood')
    expect(to('')).toBe('empty')
  })

  test('names match without the article, and exact names win over prefixes', () => {
    expect(findSurah(meta, 'nas')).toBe(114)
    expect(findSurah(meta, 'An-Nas')).toBe(114)
    expect(findSurah(meta, 'nasr')).toBe(110)
    expect(findSurah(meta, 'shams')).toBe(91)
    expect(findSurah(meta, 'imran')).toBe(3)
    expect(findSurah(meta, 'الناس')).toBe(114)
    expect(findSurah(meta, 'ناس')).toBe(114)
    expect(findSurah(meta, 'the cow')).toBe(2)
  })
})

describe('navigation', () => {
  test('ayahs and juz map to the pages of the Madinah Mushaf', () => {
    expect(pageOfAyah(meta, { surah: 1, ayah: 1 })).toBe(1)
    expect(pageOfAyah(meta, { surah: 2, ayah: 1 })).toBe(2)
    expect(pageOfAyah(meta, { surah: 18, ayah: 1 })).toBe(293)
    expect(pageOfAyah(meta, { surah: 3, ayah: 0 })).toBeUndefined()
    expect(pageOfJuz(meta, 1)).toBe(1)
    expect(pageOfJuz(meta, 30)).toBe(582)
  })

  test('facing pages put the odd page on the right', () => {
    expect(spreadOf(1)).toEqual([1, 2])
    expect(spreadOf(2)).toEqual([1, 2])
    expect(spreadOf(603)).toEqual([603, 604])
  })

  test('turning stops at the first and last page, by page or by spread', () => {
    expect(turn(1, -1)).toBe(1)
    expect(turn(604, 1)).toBe(604)
    expect(turn(50, 1)).toBe(51)
    expect(turn(50, 1, true)).toBe(51)
    expect(turn(51, 1, true)).toBe(53)
    expect(turn(604, 1, true)).toBe(603)
  })

  test('margin labels name the hizb quarter in Arabic', () => {
    expect(quarterLabel({ hizb: 1, quarter: 0 })).toBe('الحزب ١')
    expect(quarterLabel({ hizb: 3, quarter: 1 })).toBe('ربع الحزب ٣')
    expect(quarterLabel({ hizb: 60, quarter: 3 })).toBe('ثلاثة أرباع الحزب ٦٠')
    expect(pageInfo(meta, 1)).toEqual({ juz: 1, hizb: 1, quarter: 0, quarterStart: { hizb: 1, quarter: 0 } })
    expect(pageInfo(meta, 604)?.juz).toBe(30)
  })
})

describe('text', () => {
  test('digits go both ways', () => {
    expect(toArabicDigits(255)).toBe('٢٥٥')
    expect(toLatinDigits('٢:٢٥٥ ۱۲')).toBe('2:255 12')
  })

  test('folding drops tashkeel and evens out alef, ya and ta marbuta', () => {
    expect(foldArabic('البَقَرَةِ')).toBe('البقره')
    expect(foldArabic('ٱلرَّحۡمَٰنِ')).toBe('الرحمن')
    expect(foldArabic('إِبۡرَٰهِيمَ')).toBe('ابرهيم')
  })
})

describe('settings', () => {
  test('nothing stored gives the defaults', () => {
    expect(migrateSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    expect(migrateSettings('garbage')).toEqual(DEFAULT_SETTINGS)
  })

  test('bad values fall back, out-of-range ones are clamped, unknown keys go', () => {
    const settings = migrateSettings({
      page: 900,
      theme: 'purple',
      zoom: 10,
      extra: true,
      bookmarks: [{ page: 42, surah: 2, ayah: 255, createdAt: 5 }, { page: 0 }, 'x'],
      agents: { codex: { openAfterMinutes: -3 }, claude: { enabled: false } },
    })
    expect(settings.page).toBe(604)
    expect(settings.theme).toBe('day')
    expect(settings.zoom).toBe(3)
    expect('extra' in settings).toBe(false)
    expect(settings.bookmarks).toEqual([{ id: 'b5-42', page: 42, surah: 2, ayah: 255, color: 'gold', createdAt: 5 }])
    expect(settings.agents['codex']).toEqual({ enabled: true, openAfterMinutes: 0 })
    expect(settings.agents['claude']).toEqual({ enabled: false, openAfterMinutes: 2 })
  })

  test('an agent without its own settings uses the defaults', () => {
    const settings = migrateSettings({ agentDefaults: { openAfterMinutes: 5 } })
    expect(agentSettings(settings, 'gemini')).toEqual({ enabled: true, openAfterMinutes: 5 })
  })

  test('alerts default to a banner only, with the Mushaf brought to the front once the user is idle', () => {
    expect(DEFAULT_SETTINGS.alerts).toEqual({ openStyle: 'front', onlyWhenIdle: true, notify: false, notifyWhenClosed: false, sound: false })
    const settings = migrateSettings({ alerts: { notify: true, sound: 'loud', pausedUntil: 5, openStyle: 'sideways' } })
    expect(settings.alerts).toEqual({ openStyle: 'front', onlyWhenIdle: true, notify: true, notifyWhenClosed: false, sound: false })
    // "Bring to the front" off, from before there was a choice.
    expect(migrateSettings({ alerts: { focusOnOpen: false } }).alerts.openStyle).toBe('behind')
    expect(migrateSettings({ alerts: { openStyle: 'notify', onlyWhenIdle: false } }).alerts).toMatchObject({ openStyle: 'notify', onlyWhenIdle: false })
  })

  test('reading settings: auto theme, focus, paper tone and the wird are kept, bad values dropped', () => {
    expect(migrateSettings({ theme: 'auto' }).theme).toBe('auto')
    const settings = migrateSettings({
      focusMode: true,
      weight: 'bold',
      reading: { goal: 4.4, day: 'yesterday', today: [3, 3, 900, 1], streak: 2, streakDay: '2026-10-19', khatma: [5, 'x', 2] },
    })
    expect(settings.focusMode).toBe(true)
    expect(settings.weight).toBe('bold')
    expect(migrateSettings({ weight: 900, zoom: 0.5 })).toMatchObject({ weight: 'regular', zoom: 1 })
    expect(settings.reading).toEqual({ goal: 4, day: '', today: [1, 3], streak: 2, streakDay: '2026-10-19', khatma: [2, 5], khatmas: 0 })
  })
})

describe('reading', () => {
  const withGoal = (goal: number, reading: Partial<Settings['reading']> = {}): Settings =>
    migrateSettings({ reading: { goal, ...reading } })

  test('pages read count toward the day, each once, and a new day starts afresh', () => {
    let settings = withGoal(3)
    settings = countPage(settings, 10, '2026-10-20', meta).settings
    settings = countPage(settings, 10, '2026-10-20', meta).settings
    settings = countPage(settings, 11, '2026-10-20', meta).settings
    expect(settings.reading.today).toEqual([10, 11])
    settings = countPage(settings, 12, '2026-10-21', meta).settings
    expect(settings.reading).toMatchObject({ day: '2026-10-21', today: [12], khatma: [10, 11, 12] })
  })

  test('meeting the goal says so once, and the streak runs on from yesterday or starts again', () => {
    const first = countPage(withGoal(1, { streak: 4, streakDay: '2026-10-19' }), 7, '2026-10-20', meta)
    expect(first.done.goal).toBe(true)
    expect(first.settings.reading).toMatchObject({ streak: 5, streakDay: '2026-10-20' })
    expect(countPage(first.settings, 8, '2026-10-20', meta).done.goal).toBe(false)
    expect(currentStreak(first.settings.reading, '2026-10-21')).toBe(5)
    expect(currentStreak(first.settings.reading, '2026-10-22')).toBe(0)

    const afterGap = countPage(withGoal(1, { streak: 4, streakDay: '2026-10-17' }), 7, '2026-10-20', meta)
    expect(afterGap.settings.reading.streak).toBe(1)
    // Across a month's end.
    expect(countPage(withGoal(1, { streak: 2, streakDay: '2026-09-30' }), 7, '2026-10-01', meta).settings.reading.streak).toBe(3)
  })

  test('the last page of a juz completes it, and the last page of the Mushaf the khatma', () => {
    const juz1 = meta.pages.flatMap((info, i) => (info.juz === 1 ? [i + 1] : []))
    const last = juz1.at(-1) ?? 0
    const nearly = withGoal(0, { khatma: juz1.slice(0, -1) })
    expect(countPage(nearly, last, '2026-10-20', meta).done.juz).toEqual([1])
    expect(countPage(nearly, 300, '2026-10-20', meta).done.juz).toEqual([])

    const all = Array.from({ length: 604 }, (_, i) => i + 1)
    const done = countPage(withGoal(0, { khatma: all.slice(0, -1) }), 604, '2026-10-20', meta)
    expect(done.done).toMatchObject({ khatma: true, juz: [30] })
    expect(done.settings.reading).toMatchObject({ khatma: [], khatmas: 1 })
  })
})

describe('the size of the text', () => {
  test('steps up and down from any size, and stops at the ends', () => {
    expect(stepZoom(1, 1)).toBe(1.15)
    expect(stepZoom(1.2, 1)).toBe(1.3)
    expect(stepZoom(1.2, -1)).toBe(1.15)
    expect(stepZoom(3, 1)).toBe(3)
    // Never smaller than the print: the page itself is what fits the window.
    expect(stepZoom(1, -1)).toBe(1)
  })

  test('the moods, the fit and the speed are kept; unknown ones dropped', () => {
    expect(migrateSettings({ theme: 'black', fit: 'width', speed: 1.25 })).toMatchObject({ theme: 'black', fit: 'width', speed: 1.25 })
    expect(migrateSettings({ theme: 'pink', fit: 'height', speed: 7, zoom: 40 })).toMatchObject({ theme: DEFAULT_SETTINGS.theme, fit: 'auto', speed: 1, zoom: 3 })
  })
})

describe('the reciters', () => {
  test('each has its own id and names in both alphabets, and most have the whole Quran', () => {
    expect(new Set(RECITERS.map(one => one.id)).size).toBe(RECITERS.length)
    expect(RECITERS.length).toBeGreaterThan(200)
    expect(RECITERS.every(one => /[ء-ي]/.test(one.nameArabic) && /[A-Za-z]/.test(one.nameLatin))).toBe(true)
    expect(RECITERS.filter(one => one.missing.length === 0).length).toBeGreaterThan(150)
    expect(KNOWN_RECITERS.every(id => RECITERS.some(one => one.id === id))).toBe(true)
  })

  test('found however the name is typed', () => {
    expect(findReciters('الحصرى').some(one => one.id === 'mahmoud-husary/r1')).toBe(true)
    for (const typed of ['alafasy', 'Al-Afasi', 'mishary afasy']) {
      expect(findReciters(typed).some(one => one.id === DEFAULT_RECITER)).toBe(true)
    }
    for (const typed of ['husary', 'Hussari', 'khalil al-husary']) {
      expect(findReciters(typed).some(one => one.id === 'mahmoud-husary/r1')).toBe(true)
    }
    // Loosely, but not so loosely that everyone is found.
    expect(findReciters('husary').length).toBeLessThan(12)
    expect(findReciters('zzzz')).toEqual([])
  })
})

describe('tafsir and recitation', () => {
  test('ayahs step on across surahs, and stop at the first and the last', () => {
    expect(stepAyah(meta, { surah: 2, ayah: 286 }, 1)).toEqual({ surah: 3, ayah: 1 })
    expect(stepAyah(meta, { surah: 3, ayah: 1 }, -1)).toEqual({ surah: 2, ayah: 286 })
    expect(stepAyah(meta, { surah: 1, ayah: 1 }, -1)).toBeUndefined()
    expect(stepAyah(meta, { surah: 114, ayah: 6 }, 1)).toBeUndefined()
  })

  test('the tafsir follows the interface language until one is chosen', () => {
    expect(tafsirOf(migrateSettings({ language: 'ar' }))).toBe('muyassar')
    expect(tafsirOf(migrateSettings({ language: 'en' }))).toBe('ibn-kathir-en')
    expect(tafsirOf(migrateSettings({ language: 'en', tafsir: 'saadi' }))).toBe('saadi')
  })

  test('the reciter, the tafsir and the last ayah are kept; unknown ones dropped', () => {
    expect(migrateSettings({ reciter: 'husary', tafsir: 'ibn-kathir-ar', lastAyah: { surah: 2, ayah: 255 }, pageSound: true })).toMatchObject({
      // As it was called before there were hundreds of them.
      reciter: 'mahmoud-husary/r1',
      tafsir: 'ibn-kathir-ar',
      lastAyah: { surah: 2, ayah: 255 },
      pageSound: true,
    })
    expect(migrateSettings({ reciter: 'mahmoud-husary/r6', favoriteReciters: ['husary', 'someone', 'mahmoud-husary/r1', 'mahmoud-husary/r2'] })).toMatchObject({
      reciter: 'mahmoud-husary/r6',
      favoriteReciters: ['mahmoud-husary/r1', 'mahmoud-husary/r2'],
    })
    expect(migrateSettings({ reciter: 'someone', tafsir: 'jalalayn', lastAyah: { surah: 115, ayah: 1 } })).toMatchObject({
      reciter: DEFAULT_RECITER,
      tafsir: null,
      lastAyah: null,
    })
  })
})

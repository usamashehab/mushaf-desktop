import type { ReciteBridge } from '@mushaf/reader'

type Listener<T> = (value: T) => void

/**
 * A mic with nothing behind it, for the browser build with `?recite=demo`: started, it
 * "hears" the opening of Surah Al-Mulk with a word wrong and one left out, a stretch
 * every 1.5 s, so the reciting mode can be seen and its look checked.
 * `window.mushafRecite.hear(text)` says more.
 */
export function demoRecite(): ReciteBridge {
  const listeners = { heard: new Set<Listener<string>>(), level: new Set<Listener<number>>(), ended: new Set<Listener<string | null>>() }
  const add = <T>(set: Set<Listener<T>>, listener: Listener<T>) => {
    set.add(listener)

    return () => void set.delete(listener)
  }
  const script = [
    'أعوذ بالله من الشيطان الرجيم بسم الله الرحمن الرحيم',
    'تَبَارَكَ الَّذِي بِيَدِهِ الْمُلْكُ وَخَلَقَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ',
    'الَّذِي خَلَقَ الْمَوْتَ وَالْحَيَاةَ أَيُّكُمْ أَحْسَنُ عَمَلًا وَهُوَ الْعَزِيزُ الْغَفُورُ',
    'الَّذِي خَلَقَ سَبْعَ سَمَاوَاتٍ طِبَاقًا مَا تَرَى فِي خَلْقِ الرَّحْمَنِ مِنْ تَفَاوُتٍ',
  ]
  let timers: ReturnType<typeof setTimeout>[] = []
  const hear = (text: string) => listeners.heard.forEach(listener => listener(text))
  Object.assign(window, { mushafRecite: { hear } })

  return {
    model: async () => ({ ready: true, size: 175_209_680 }),
    download: async onProgress => onProgress(1, 1),
    start: async () => {
      timers = script.map((text, i) => setTimeout(() => hear(text), 1500 * (i + 1)))
      timers.push(setInterval(() => listeners.level.forEach(listener => listener(Math.random())), 120) as unknown as ReturnType<typeof setTimeout>)
    },
    stop: async () => {
      timers.forEach(timer => clearTimeout(timer))
      timers.forEach(timer => clearInterval(timer))
      setTimeout(() => listeners.ended.forEach(listener => listener(null)), 300)
    },
    onHeard: listener => add(listeners.heard, listener),
    onLevel: listener => add(listeners.level, listener),
    onEnded: listener => add(listeners.ended, listener),
  }
}

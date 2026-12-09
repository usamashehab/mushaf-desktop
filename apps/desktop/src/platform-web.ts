import type { Settings } from '@mushaf/core'
import type { Platform } from '@mushaf/reader'

import { demoAgents } from './agents-demo.ts'
import { extraFontPath, pageFontPath } from './fonts.ts'
import { quranComLibrary } from './library.ts'
import { demoRecite } from './recite-demo.ts'

const KEY = 'mushaf.settings'

/** The reader in a plain browser: fonts from the dev server, settings in localStorage. */
export const webPlatform: Platform = {
  pageFont: (pack, page) => `/fonts/${pageFontPath(pack, page)}`,
  extraFont: (pack, which) => `/fonts/${extraFontPath(pack, which)}`,
  loadSettings: async () => {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown
    } catch {
      return null
    }
  },
  saveSettings: async (settings: Settings) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings))
    } catch {
      // Private windows may refuse storage; the reader keeps working without it.
    }
  },
  library: quranComLibrary(),
  ...(new URLSearchParams(location.search).get('agents') === 'demo' ? { agents: demoAgents() } : {}),
  ...(new URLSearchParams(location.search).get('recite') === 'demo' ? { recite: demoRecite() } : {}),
}

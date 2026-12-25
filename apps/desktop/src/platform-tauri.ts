import { onBackButtonPress } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

import type { Settings } from '@mushaf/core'
import type { AgentAlert, AgentSession, AgentsBridge, Integration, Platform, ReciteBridge } from '@mushaf/reader'

import { extraFontPath, pageFontPath, type FontFile } from './fonts.ts'
import { onlineLibrary } from './library.ts'

const IS_ANDROID = import.meta.env['TAURI_ENV_PLATFORM'] === 'android'
/** Built for a phone or a tablet, where no coding agents run. */
const IS_MOBILE = IS_ANDROID || import.meta.env['TAURI_ENV_PLATFORM'] === 'ios'

export const isTauri = () => '__TAURI_INTERNALS__' in window

// The app serves its fonts on its own scheme; WebView2 on Windows and Android's web view
// reach custom schemes as http://<scheme>.localhost.
const FONTS = IS_ANDROID || navigator.userAgent.includes('Windows') ? 'http://mushaf.localhost/fonts' : 'mushaf://localhost/fonts'

/** Subscribes now, unsubscribes whenever asked, even before the subscription lands. */
function on<T>(event: string, listener: (payload: T) => void): () => void {
  let stopped = false
  let stop: (() => void) | undefined
  void listen<T>(event, message => listener(message.payload)).then(unlisten => {
    if (stopped) {
      unlisten()
    } else {
      stop = unlisten
    }
  })

  return () => {
    stopped = true
    stop?.()
  }
}

const agents: AgentsBridge = {
  state: () => invoke<{ sessions: AgentSession[]; pausedUntil: number | null }>('agent_state'),
  onSessions: listener => on<AgentSession[]>('agent-sessions', listener),
  onAlert: listener => on<AgentAlert>('agent-alert', listener),
  onPause: listener => on<number | null>('agent-pause', listener),
  onOpenPlace: listener => on<string>('open-place', listener),
  takeOpenPlace: () => invoke<string | null>('take_open_place'),
  pause: until => invoke('pause_alerts', { until }),
  integrations: () => invoke<Integration[]>('integrations_status'),
  setIntegration: (id, on) => invoke<Integration>('integrations_set', { id, on }),
}

// Reciting from memory: the mic and the speech model live on the app's side.
const recite: ReciteBridge = {
  model: () => invoke<{ ready: boolean; size: number }>('recite_model'),
  download: async onProgress => {
    const stop = await listen<{ bytes: number; total: number }>('recite-model-progress', event => onProgress(event.payload.bytes, event.payload.total))
    try {
      await invoke('download_recite_model')
    } finally {
      stop()
    }
  },
  warm: () => void invoke('recite_warm'),
  start: async (keep = false, into) => {
    const id = await invoke<string | null>('recite_start', { keep, into })
    // Left while the mic was opening, and perhaps before the app's side was asked to: it closes.
    if (IS_MOBILE && document.hidden) {
      await invoke('recite_leave')
    }

    return id
  },
  stop: () => invoke('recite_stop'),
  chime: () => void invoke('recite_chime'),
  onHeard: listener => on<{ text: string; from: number; to: number }>('recite-heard', ({ text, ...at }) => listener(text, at)),
  onHearing: listener => on<string>('recite-hearing', listener),
  onLevel: listener => on<number>('recite-level', listener),
  onEnded: listener => on<string | null>('recite-ended', listener),
  kept: {
    list: () => invoke<{ id: string; review: unknown }[]>('recitals'),
    save: (id, review) => invoke('save_recital', { id, review }),
    remove: id => invoke('delete_recital', { id }),
    sound: (id, { from, to }) => invoke<ArrayBuffer>('recital_sound', { id, from, to }),
  },
}

// A phone stops an app in the background, mic and all: the recital ends there.
if (IS_MOBILE) {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      void invoke('recite_leave')
    }
  })
}

/** Keeps what the phone's own bars cover in `--covered-*`, for the reader to stay clear of. */
function followInsets(insets: { covered(): string }) {
  const apply = () => {
    const covered = insets.covered().split(',')
    for (const [i, side] of ['top', 'right', 'bottom', 'left'].entries()) {
      document.documentElement.style.setProperty(`--covered-${side}`, `${covered[i] ?? 0}px`)
    }
  }
  window.addEventListener('mushaf-insets', apply)
  apply()
}
if (IS_ANDROID && 'MushafInsets' in window) {
  followInsets(window.MushafInsets as { covered(): string })
}

/** Takes the back button until unsubscribed; it is then the phone's again, and leaves the app. */
function onBack(listener: () => void): () => void {
  const taken = onBackButtonPress(listener)

  return () => void taken.then(back => back.unregister())
}

/** The reader in the app: fonts from the app's data folder, settings in its config folder. */
export const tauriPlatform: Platform = {
  pageFont: (pack, page) => `${FONTS}/${pageFontPath(pack, page)}`,
  extraFont: (pack, which) => `${FONTS}/${extraFontPath(pack, which)}`,
  loadSettings: () => invoke<unknown>('load_settings'),
  saveSettings: (settings: Settings) => invoke('save_settings', { settings }),
  ...(IS_MOBILE ? {} : { agents }),
  ...(IS_ANDROID ? { onBack } : {}),
  library: onlineLibrary(),
  recite,
}

export interface DownloadProgress {
  done: number
  total: number
  bytes: number
  total_bytes: number
}

/** The names of the fonts not yet downloaded. */
export const missingFonts = (files: FontFile[]) => invoke<string[]>('fonts_missing', { files })

/** Downloads the missing fonts, reporting progress as it goes. */
export async function downloadFonts(files: FontFile[], onProgress: (progress: DownloadProgress) => void) {
  const stop = await listen<DownloadProgress>('fonts-progress', event => onProgress(event.payload))
  try {
    await invoke('download_fonts', { files })
  } finally {
    stop()
  }
}

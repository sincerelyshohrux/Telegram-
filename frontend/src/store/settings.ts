import { create } from 'zustand'
import { applyAccent, type WallpaperId } from '../utils/theme'

/** Per-device preferences (kept in localStorage, like Telegram's local settings). */
export interface Settings {
  sendWithEnter: boolean
  largeEmoji: boolean
  notifications: boolean
  notifyPrivate: boolean
  notifyGroups: boolean
  showMessageText: boolean
  sound: boolean
  accent: string
  textSize: number
  wallpaper: WallpaperId
}

const KEY = 'chatgram-settings'

const DEFAULTS: Settings = {
  sendWithEnter: true,
  largeEmoji: true,
  notifications: true,
  notifyPrivate: true,
  notifyGroups: true,
  showMessageText: true,
  sound: true,
  accent: 'blue',
  textSize: 15,
  wallpaper: 'default',
}

function load(): Settings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<Settings>) }
  } catch {
    return DEFAULTS
  }
}

function apply(s: Settings) {
  applyAccent(s.accent)
  const root = document.documentElement
  root.style.setProperty('--msg-font', `${s.textSize}px`)
  root.dataset.wallpaper = s.wallpaper
}

interface SettingsState extends Settings {
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void
}

export const useSettings = create<SettingsState>((set, get) => {
  const initial = load()
  apply(initial)
  return {
    ...initial,
    set: (key, value) => {
      set({ [key]: value } as Pick<Settings, typeof key>)
      const { set: _ignored, ...current } = get()
      void _ignored
      try {
        localStorage.setItem(KEY, JSON.stringify(current))
      } catch {
        /* storage may be unavailable */
      }
      apply(current)
    },
  }
})

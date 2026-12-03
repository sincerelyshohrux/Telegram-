import { create } from 'zustand'
import {
  applyAccent,
  applyAppIcon,
  isDarkNow,
  type AutoNight,
  type ColorTheme,
  type FontChoice,
  type WallpaperId,
} from '../utils/theme'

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
  colorTheme: ColorTheme
  autoNight: AutoNight
  bubbleMode: boolean
  font: FontChoice
  appIcon: string
  /** Days to keep cached media per chat type; 0 = forever */
  keepMedia: { private: number; groups: number; channels: number; stories: number }
  /** Language code messages are translated into ('' = browser language) */
  translateTo: string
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
  colorTheme: legacyTheme(),
  autoNight: 'off',
  bubbleMode: true,
  font: 'default',
  appIcon: 'default',
  keepMedia: { private: 0, groups: 30, channels: 7, stories: 7 },
  translateTo: '',
}

/** Earlier versions stored only light/dark. */
function legacyTheme(): ColorTheme {
  try {
    const old = localStorage.getItem('chatgram-theme')
    if (old === 'dark') return 'night'
    if (old === 'light') return 'classic'
  } catch {
    /* ignore */
  }
  return 'system'
}

type DarkListener = (dark: boolean) => void
const darkListeners: DarkListener[] = []
export function onDarkChange(fn: DarkListener) {
  darkListeners.push(fn)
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
  root.dataset.theme = s.colorTheme
  root.dataset.font = s.font
  root.dataset.bubbles = s.bubbleMode ? 'on' : 'off'
  const dark = isDarkNow(s.colorTheme, s.autoNight)
  if (root.classList.contains('dark') !== dark) {
    root.classList.toggle('dark', dark)
    darkListeners.forEach((fn) => fn(dark))
  }
  applyAppIcon(s.appIcon)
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

// Follow the system theme and the Auto-Night schedule
const recheck = () => {
  const { set: _s, ...current } = useSettings.getState()
  void _s
  apply(current)
}
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', recheck)
setInterval(recheck, 60_000)

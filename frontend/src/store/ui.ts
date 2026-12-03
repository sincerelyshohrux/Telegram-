import { create } from 'zustand'

type Theme = 'light' | 'dark'
export type ConnectionStatus = 'connecting' | 'online' | 'offline'

const THEME_KEY = 'chatgram-theme'

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    /* ignore */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
}

export type LeftTab = 'contacts' | 'calls' | 'chats' | 'settings'
export type SettingsPage =
  | 'profile'
  | 'profile-edit'
  | 'general'
  | 'notifications'
  | 'privacy'
  | 'sessions'
  | 'appearance'
  | 'folders'
  | 'stickers'
  | 'folder-new'
  | `folder-${number}`

export interface Toast {
  id: number
  title: string
  text: string
}

interface UiState {
  theme: Theme
  connection: ConnectionStatus
  toasts: Toast[]
  leftTab: LeftTab
  settingsPage: SettingsPage | null
  /** null = All Chats, -1 = Unread, otherwise a folder id */
  activeFolder: number | null
  archiveOpen: boolean
  setArchiveOpen: (open: boolean) => void
  setLeftTab: (tab: LeftTab) => void
  openSettings: (page: SettingsPage | null) => void
  setActiveFolder: (id: number | null) => void
  setTheme: (theme: Theme) => void
  toggleTheme: () => void
  setConnection: (s: ConnectionStatus) => void
  pushToast: (title: string, text: string, ttlMs?: number) => void
  dismissToast: (id: number) => void
}

let toastSeq = 0

export const useUiStore = create<UiState>((set, get) => {
  const theme = initialTheme()
  applyTheme(theme)
  return {
    theme,
    connection: 'connecting',
    toasts: [],
    leftTab: 'chats',
    settingsPage: null,
    activeFolder: null,
    archiveOpen: false,
    setArchiveOpen: (archiveOpen) => set({ archiveOpen }),
    setLeftTab: (leftTab) => set({ leftTab, settingsPage: leftTab === 'settings' ? get().settingsPage : null }),
    openSettings: (settingsPage) => set({ leftTab: 'settings', settingsPage }),
    setActiveFolder: (activeFolder) => set({ activeFolder }),
    setTheme: (theme) => {
      applyTheme(theme)
      try {
        localStorage.setItem(THEME_KEY, theme)
      } catch {
        /* ignore */
      }
      set({ theme })
    },
    toggleTheme: () => get().setTheme(get().theme === 'dark' ? 'light' : 'dark'),
    setConnection: (connection) => set({ connection }),
    pushToast: (title, text, ttlMs = 60_000) => {
      const id = ++toastSeq
      set((s) => ({ toasts: [...s.toasts, { id, title, text }] }))
      setTimeout(() => get().dismissToast(id), ttlMs)
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  }
})

import { create } from 'zustand'
import { onDarkChange, useSettings } from './settings'

type Theme = 'light' | 'dark'
export type ConnectionStatus = 'connecting' | 'online' | 'offline'

function initialTheme(): Theme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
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
  | 'storage'
  | 'blocked'
  | 'two-step'
  | 'language'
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
  /** Scroll to this message once its chat is open (global search, shared media) */
  jumpTarget: { chatId: number; messageId: number } | null
  setJumpTarget: (t: { chatId: number; messageId: number } | null) => void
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
  onDarkChange((dark) => set({ theme: dark ? 'dark' : 'light' }))
  return {
    theme,
    connection: 'connecting',
    toasts: [],
    leftTab: 'chats',
    settingsPage: null,
    activeFolder: null,
    archiveOpen: false,
    setArchiveOpen: (archiveOpen) => set({ archiveOpen }),
    jumpTarget: null,
    setJumpTarget: (jumpTarget) => set({ jumpTarget }),
    setLeftTab: (leftTab) => set({ leftTab, settingsPage: leftTab === 'settings' ? get().settingsPage : null }),
    openSettings: (settingsPage) => set({ leftTab: 'settings', settingsPage }),
    setActiveFolder: (activeFolder) => set({ activeFolder }),
    setTheme: (theme) => {
      // A manual choice switches to a fixed theme and turns Auto-Night off
      const st = useSettings.getState()
      st.set('autoNight', 'off')
      st.set('colorTheme', theme === 'dark' ? 'night' : st.colorTheme === 'day' ? 'day' : 'classic')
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

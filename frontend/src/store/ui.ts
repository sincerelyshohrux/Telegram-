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

export interface Toast {
  id: number
  title: string
  text: string
}

interface UiState {
  theme: Theme
  connection: ConnectionStatus
  toasts: Toast[]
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
    toggleTheme: () => {
      const next: Theme = get().theme === 'dark' ? 'light' : 'dark'
      applyTheme(next)
      try {
        localStorage.setItem(THEME_KEY, next)
      } catch {
        /* ignore */
      }
      set({ theme: next })
    },
    setConnection: (connection) => set({ connection }),
    pushToast: (title, text, ttlMs = 60_000) => {
      const id = ++toastSeq
      set((s) => ({ toasts: [...s.toasts, { id, title, text }] }))
      setTimeout(() => get().dismissToast(id), ttlMs)
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  }
})

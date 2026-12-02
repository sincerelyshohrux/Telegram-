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

interface UiState {
  theme: Theme
  connection: ConnectionStatus
  toggleTheme: () => void
  setConnection: (s: ConnectionStatus) => void
}

export const useUiStore = create<UiState>((set, get) => {
  const theme = initialTheme()
  applyTheme(theme)
  return {
    theme,
    connection: 'connecting',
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
  }
})

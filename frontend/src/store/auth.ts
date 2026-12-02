import { create } from 'zustand'
import { authApi } from '../api'
import { setSessionExpiredHandler, tokens } from '../api/client'
import type { User } from '../types'

type Status = 'loading' | 'authenticated' | 'guest'

interface AuthState {
  user: User | null
  status: Status
  init: () => Promise<void>
  login: (username: string, password: string) => Promise<void>
  register: (username: string, displayName: string, password: string) => Promise<void>
  logout: () => Promise<void>
  setUser: (user: User) => void
  reset: () => void
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  status: 'loading',

  init: async () => {
    if (!tokens.access && !tokens.refresh) {
      set({ status: 'guest' })
      return
    }
    try {
      const user = await authApi.me() // interceptor refreshes an expired access token
      set({ user, status: 'authenticated' })
    } catch {
      tokens.clear()
      set({ user: null, status: 'guest' })
    }
  },

  login: async (username, password) => {
    const res = await authApi.login({ username, password })
    tokens.set(res.access_token, res.refresh_token)
    set({ user: res.user, status: 'authenticated' })
  },

  register: async (username, displayName, password) => {
    const res = await authApi.register({ username, display_name: displayName, password })
    tokens.set(res.access_token, res.refresh_token)
    set({ user: res.user, status: 'authenticated' })
  },

  logout: async () => {
    try {
      await authApi.logout(tokens.refresh)
    } catch {
      // Logging out locally is what matters
    }
    get().reset()
  },

  setUser: (user) => set({ user }),

  reset: () => {
    tokens.clear()
    set({ user: null, status: 'guest' })
  },
}))

setSessionExpiredHandler(() => {
  if (useAuthStore.getState().status !== 'guest') useAuthStore.getState().reset()
})

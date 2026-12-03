import { create } from 'zustand'
import { authApi } from '../api'
import { AxiosError } from 'axios'
import { setSessionExpiredHandler, tokens } from '../api/client'
import type { TokenResponse, User } from '../types'

type Status = 'loading' | 'authenticated' | 'guest'

interface AuthState {
  user: User | null
  status: Status
  init: () => Promise<void>
  startSession: (res: TokenResponse) => void
  logout: () => Promise<void>
  setUser: (user: User) => void
  reset: () => void
}

// The last known profile, so the app (e.g. the installed PWA) can start without a connection
const USER_KEY = 'chatgram-user'
const cachedUser = (): User | null => {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as User) : null
  } catch {
    return null
  }
}
const cacheUser = (user: User | null) => {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user))
    else localStorage.removeItem(USER_KEY)
  } catch {
    /* storage full / private mode */
  }
}
const isAuthRejection = (e: unknown) => e instanceof AxiosError && e.response?.status === 401

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  status: 'loading',

  init: async () => {
    if (!tokens.access && !tokens.refresh) {
      set({ status: 'guest' })
      return
    }
    const load = async (): Promise<boolean> => {
      try {
        const user = await authApi.me() // interceptor refreshes an expired access token
        cacheUser(user)
        set({ user, status: 'authenticated' })
        return true
      } catch (e) {
        if (isAuthRejection(e) || (!tokens.access && !tokens.refresh)) {
          get().reset()
          return true
        }
        return false // offline or server down: keep the session
      }
    }
    if (await load()) return
    const cached = cachedUser()
    if (cached) set({ user: cached, status: 'authenticated' })
    // Keep trying until the server answers (the WebSocket reconnects on its own)
    let delay = 2000
    const retry = async () => {
      if (get().status === 'guest' || (await load())) return
      delay = Math.min(delay * 2, 30_000)
      setTimeout(() => void retry(), delay)
    }
    setTimeout(() => void retry(), delay)
  },

  startSession: (res) => {
    tokens.set(res.access_token, res.refresh_token)
    cacheUser(res.user)
    set({ user: res.user, status: 'authenticated' })
  },

  logout: async () => {
    try {
      // Stop push notifications for this browser before the session ends
      await import('../utils/push').then((m) => m.forgetPushOnLogout())
      await authApi.logout(tokens.refresh)
    } catch {
      // Logging out locally is what matters
    }
    get().reset()
  },

  setUser: (user) => {
    cacheUser(user)
    set({ user })
  },

  reset: () => {
    tokens.clear()
    cacheUser(null)
    set({ user: null, status: 'guest' })
  },
}))

setSessionExpiredHandler(() => {
  if (useAuthStore.getState().status !== 'guest') useAuthStore.getState().reset()
})

import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import type { TokenResponse } from '../types'

const ACCESS_KEY = 'chatgram-access'
const REFRESH_KEY = 'chatgram-refresh'

export const tokens = {
  get access() {
    return localStorage.getItem(ACCESS_KEY)
  },
  get refresh() {
    return localStorage.getItem(REFRESH_KEY)
  },
  set(access: string, refresh: string) {
    localStorage.setItem(ACCESS_KEY, access)
    localStorage.setItem(REFRESH_KEY, refresh)
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY)
    localStorage.removeItem(REFRESH_KEY)
  },
}

// Base URL is empty: Vite (dev) and nginx (Docker) proxy /api to the backend
export const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || '' })

api.interceptors.request.use((config) => {
  const token = tokens.access
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Called when the refresh token is no longer valid (set by the auth store)
let onSessionExpired: () => void = () => {}
export function setSessionExpiredHandler(fn: () => void) {
  onSessionExpired = fn
}

let refreshPromise: Promise<string> | null = null

/** Refresh the token pair once, even if many requests fail at the same time. */
export function refreshAccessToken(): Promise<string> {
  if (!refreshPromise) {
    const refresh = tokens.refresh
    refreshPromise = (
      refresh
        ? axios
            .post<TokenResponse>(`${api.defaults.baseURL}/api/auth/refresh`, { refresh_token: refresh })
            .then((r) => {
              tokens.set(r.data.access_token, r.data.refresh_token)
              return r.data.access_token
            })
        : Promise.reject(new Error('No refresh token'))
    )
      .catch((err) => {
        // Only a definite rejection ends the session; network errors keep tokens for a retry
        if (!refresh || (err instanceof AxiosError && err.response?.status === 401)) {
          tokens.clear()
          onSessionExpired()
        }
        throw err
      })
      .finally(() => {
        refreshPromise = null
      })
  }
  return refreshPromise
}

type RetryConfig = InternalAxiosRequestConfig & { _retried?: boolean }

api.interceptors.response.use(
  (r) => r,
  async (error: AxiosError) => {
    const config = error.config as RetryConfig | undefined
    const url = config?.url || ''
    const isAuthCall = /\/api\/auth\/(send-code|sign-in|sign-up|refresh|qr$|qr\/[^/]+\/poll)/.test(url)
    if (error.response?.status === 401 && config && !config._retried && !isAuthCall) {
      config._retried = true
      const access = await refreshAccessToken()
      config.headers.Authorization = `Bearer ${access}`
      return api(config)
    }
    return Promise.reject(error)
  },
)

/** Turn any API error into a human readable message. */
export function errorMessage(err: unknown, fallback = 'Something went wrong'): string {
  if (err instanceof AxiosError) {
    if (!err.response) return 'Cannot reach the server. Check your connection.'
    const data = err.response.data as { detail?: unknown; errors?: { message: string }[] } | undefined
    // A single field error reads better without the "field:" prefix
    if (data?.errors?.length === 1) return data.errors[0].message
    const detail = data?.detail
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail)) return detail.map((d) => d?.msg ?? String(d)).join('; ')
    if (err.response.status === 413) return 'File is too large'
    return `${fallback} (${err.response.status})`
  }
  if (err instanceof Error) return err.message
  return fallback
}

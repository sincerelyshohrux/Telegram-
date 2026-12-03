/** Web Push: notifications from the server while Chatgram is closed. */
import { api } from '../api/client'

const PREF = 'chatgram-push'

export type PushStatus = 'unsupported' | 'insecure' | 'server-off' | 'denied' | 'off' | 'on'

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

function wanted(): boolean {
  try {
    return localStorage.getItem(PREF) === '1'
  } catch {
    return false
  }
}

function setWanted(on: boolean) {
  try {
    if (on) localStorage.setItem(PREF, '1')
    else localStorage.removeItem(PREF)
  } catch {
    /* private mode */
  }
}

function keyBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4)
  const raw = atob(b64)
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.length) return false
  const x = new Uint8Array(a)
  return x.every((v, i) => v === b[i])
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/')
  if (existing) return existing
  await navigator.serviceWorker.register('/sw.js')
  return navigator.serviceWorker.ready
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration('/')
  return reg ? reg.pushManager.getSubscription() : null
}

export async function pushStatus(): Promise<PushStatus> {
  if (!window.isSecureContext) return 'insecure'
  if (!pushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  if (!wanted() || Notification.permission !== 'granted') return 'off'
  return (await currentSubscription()) ? 'on' : 'off'
}

/** Subscribe this browser and register it for the logged-in session. Asks for permission if needed. */
export async function enablePush(preview: boolean, { prompt = true } = {}): Promise<PushStatus> {
  if (!window.isSecureContext) return 'insecure'
  if (!pushSupported()) return 'unsupported'
  const permission = prompt ? await Notification.requestPermission() : Notification.permission
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off'
  const { data } = await api.get<{ enabled: boolean; public_key: string | null }>('/api/push/key')
  if (!data.enabled || !data.public_key) return 'server-off'
  const key = keyBytes(data.public_key)
  const reg = await registration()
  let sub = await reg.pushManager.getSubscription()
  // The server's key changed (e.g. a new install): the old subscription can't be used
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe().catch(() => undefined)
    sub = null
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  const json = sub.toJSON()
  await api.post('/api/push/subscribe', { endpoint: json.endpoint, keys: json.keys, preview })
  setWanted(true)
  return 'on'
}

export async function disablePush(): Promise<void> {
  setWanted(false)
  const sub = await currentSubscription()
  if (!sub) return
  await api.post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined)
  await sub.unsubscribe().catch(() => undefined)
}

/** After login / app start: keep the subscription registered for this session (never prompts). */
export async function syncPush(preview: boolean): Promise<void> {
  if (!wanted() || !pushSupported() || !window.isSecureContext) return
  if (Notification.permission !== 'granted') {
    if (Notification.permission === 'denied') setWanted(false)
    return
  }
  await enablePush(preview, { prompt: false }).catch(() => undefined)
}

/** Before logging out: stop pushes for this browser (another account may log in here). */
export async function forgetPushOnLogout(): Promise<void> {
  const sub = await currentSubscription().catch(() => null)
  if (sub) await api.post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined)
}

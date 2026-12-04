/**
 * Live locations I'm sharing: while Chatgram is open, the device's position is sent
 * to each active live-location message (at most every 15 s).
 */
import { messagesApi } from '../api'

const KEY = 'chatgram-live-locations'
const MIN_INTERVAL = 15_000

type Entry = { id: number; until: number }

function read(): Entry[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]') as Entry[]
    return list.filter((e) => e.until > Date.now())
  } catch {
    return []
  }
}

function write(list: Entry[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event('chatgram:live-changed'))
}

export function startLiveLocation(messageId: number, untilIso: string) {
  write([...read().filter((e) => e.id !== messageId), { id: messageId, until: new Date(untilIso).getTime() }])
}

export function stopLiveLocation(messageId: number) {
  write(read().filter((e) => e.id !== messageId))
}

/** Runs for the whole session (see Main): watches the position while anything is shared. */
export function runLiveLocationUpdater(): () => void {
  let watch: number | null = null
  let last = 0
  const sync = () => {
    const active = read()
    if (!active.length || !('geolocation' in navigator)) {
      if (watch !== null) navigator.geolocation.clearWatch(watch)
      watch = null
      return
    }
    if (watch !== null) return
    watch = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now()
        if (now - last < MIN_INTERVAL) return
        last = now
        const list = read()
        if (!list.length) return sync()
        for (const e of list) {
          messagesApi.updateLocation(e.id, pos.coords.latitude, pos.coords.longitude, pos.coords.heading)
            .catch(() => stopLiveLocation(e.id)) // ended or deleted
        }
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 10_000 },
    )
  }
  sync()
  window.addEventListener('chatgram:live-changed', sync)
  const expiry = window.setInterval(sync, 60_000)
  return () => {
    window.removeEventListener('chatgram:live-changed', sync)
    window.clearInterval(expiry)
    if (watch !== null) navigator.geolocation.clearWatch(watch)
  }
}

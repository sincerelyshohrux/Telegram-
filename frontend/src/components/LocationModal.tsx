import { useEffect, useState } from 'react'
import { messagesApi } from '../api'
import { errorMessage } from '../api/client'
import type { Message } from '../types'
import { startLiveLocation } from '../utils/liveLocation'
import { MapPreview } from './LocationMap'
import Modal from './Modal'
import Spinner from './Spinner'
import { tr } from '../i18n'

const LIVE: [string, number][] = [['15 minutes', 900], ['1 hour', 3600], ['8 hours', 28800]]

/** Send your current location, or share it live for a while. */
export default function LocationModal({ chatId, replyToId, onSent, onClose }: {
  chatId: number
  replyToId: number | null
  onSent: (m: Message) => void
  onClose: () => void
}) {
  const [pos, setPos] = useState<{ lat: number; lng: number; accuracy: number } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [liveOpen, setLiveOpen] = useState(false)

  const locate = () => {
    setError('')
    setPos(null)
    if (!('geolocation' in navigator)) return setError("This browser can't share your location.")
    navigator.geolocation.getCurrentPosition(
      (p) => setPos({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => setError(e.code === e.PERMISSION_DENIED
        ? 'Location access is blocked. Allow it for this site in your browser settings.'
        : "Couldn't find your location. Try again."),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    )
  }
  useEffect(locate, [])

  const send = async (live?: number) => {
    if (!pos) return
    setBusy(true)
    setError('')
    try {
      const m = await messagesApi.sendLocation(chatId, pos.lat, pos.lng, live, replyToId)
      if (live && m.location?.live_until) startLiveLocation(m.id, m.location.live_until)
      onSent(m)
      onClose()
    } catch (e) {
      setError(errorMessage(e, 'Location was not sent'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={tr("Location")} onClose={onClose}>
      <div className="flex justify-center bg-slate-100 dark:bg-night-900">
        {pos ? <MapPreview lat={pos.lat} lng={pos.lng} zoom={16} width={448} height={220} /> : (
          <div className="flex h-[220px] items-center justify-center">{!error && <Spinner className="h-6 w-6 text-brand-500" />}</div>
        )}
      </div>
      <div className="p-3">
        {error && (
          <div className="mb-2 flex items-center gap-2 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-500">
            <span className="flex-1">{error}</span>
            <button className="font-semibold hover:underline" onClick={locate}>{tr("Try again")}</button>
          </div>
        )}
        <button className="menu-item rounded-xl" disabled={!pos || busy} onClick={() => void send()}>
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-500 text-lg text-white">📍</span>
          <span className="text-left">
            <span className="block font-semibold">{tr("Send my current location")}</span>
            <span className="block text-xs text-slate-500">{pos ? `Accurate to ${Math.round(pos.accuracy)} m` : tr("Locating…")}</span>
          </span>
          {busy && <Spinner className="ml-auto h-4 w-4" />}
        </button>
        <button className="menu-item rounded-xl" disabled={!pos || busy} onClick={() => setLiveOpen((v) => !v)} aria-expanded={liveOpen}>
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500 text-lg text-white">📡</span>
          <span className="text-left">
            <span className="block font-semibold">{tr("Share my live location for…")}</span>
            <span className="block text-xs text-slate-500">{tr("Updated while Chatgram is open")}</span>
          </span>
        </button>
        {liveOpen && (
          <div className="flex gap-2 px-2 pb-1 pt-1">
            {LIVE.map(([label, sec]) => (
              <button key={sec} className="flex-1 rounded-full bg-emerald-500/10 py-2 text-sm font-semibold text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400"
                disabled={busy} onClick={() => void send(sec)}>{tr(label)}</button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

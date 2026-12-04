import { useEffect, useState } from 'react'
import { messagesApi } from '../api'
import type { Message, MessageLocation } from '../types'
import { stopLiveLocation } from '../utils/liveLocation'
import { tr } from '../i18n'

const TILE = 256

/** A small OpenStreetMap view (3×3 tiles) with a pin in the middle. */
export function MapPreview({ lat, lng, zoom = 15, width = 280, height = 160, heading }: {
  lat: number; lng: number; zoom?: number; width?: number; height?: number; heading?: number
}) {
  const n = 2 ** zoom
  const fx = ((lng + 180) / 360) * n
  const rad = (lat * Math.PI) / 180
  const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n
  const tx = Math.floor(fx)
  const ty = Math.floor(fy)
  const tiles = []
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const x = (((tx + dx) % n) + n) % n
      const y = ty + dy
      if (y < 0 || y >= n) continue
      tiles.push(
        <img key={`${dx}:${dy}`} alt="" draggable={false} loading="lazy"
          src={`https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`}
          className="absolute max-w-none select-none" width={TILE} height={TILE}
          onError={(e) => { e.currentTarget.style.visibility = 'hidden' }}
          style={{ left: width / 2 + (tx + dx - fx) * TILE, top: height / 2 + (ty + dy - fy) * TILE }} />,
      )
    }
  }
  return (
    <div className="relative overflow-hidden bg-slate-200 dark:bg-night-700" style={{ width, height }} data-testid="map">
      {tiles}
      <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full text-3xl drop-shadow" aria-hidden
        style={heading != null ? { transform: `translate(-50%,-100%) rotate(${heading}deg)` } : undefined}>📍</span>
      <span className="absolute bottom-0 right-0 bg-white/80 px-1 text-[9px] text-slate-600">{tr("© OpenStreetMap")}</span>
    </div>
  )
}

function ago(iso?: string) {
  if (!iso) return ''
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  return `${Math.floor(s / 3600)} h ago`
}

function left(iso: string) {
  const s = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000))
  return s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min left` : `${Math.ceil(s / 60)} min left`
}

/** A location message (static or live). */
export default function LocationBubble({ message, mine }: { message: Message; mine: boolean }) {
  const loc = message.location as MessageLocation
  const [, tick] = useState(0)
  const live = !!loc.live_until && new Date(loc.live_until).getTime() > Date.now()
  useEffect(() => {
    if (!loc.live_until) return
    const t = window.setInterval(() => tick((x) => x + 1), 30_000)
    return () => window.clearInterval(t)
  }, [loc.live_until])
  const href = `https://www.openstreetmap.org/?mlat=${loc.lat}&mlon=${loc.lng}#map=16/${loc.lat}/${loc.lng}`
  return (
    <div className="-mx-3 -mt-1 mb-1 overflow-hidden rounded-t-xl" data-testid="location">
      <a href={href} target="_blank" rel="noopener noreferrer" title={tr("Open in OpenStreetMap")}>
        <MapPreview lat={loc.lat} lng={loc.lng} heading={live ? loc.heading : undefined} />
      </a>
      <div className="px-3 pt-1.5">
        {loc.live_until ? (
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{live ? tr("Live location") : tr("Location sharing ended")}</p>
              <p className="text-xs opacity-70">{live ? `updated ${ago(loc.updated_at)} · ${left(loc.live_until)}` : `last updated ${ago(loc.updated_at)}`}</p>
            </div>
            {live && mine && (
              <button className="rounded-full px-2 py-1 text-xs font-semibold text-red-500 hover:bg-red-500/10"
                onClick={() => {
                  stopLiveLocation(message.id)
                  void messagesApi.stopLocation(message.id).catch(() => undefined)
                }}>{tr("Stop sharing")}</button>
            )}
          </div>
        ) : (
          <p className="text-sm font-medium">{tr("📍 Location")}</p>
        )}
      </div>
    </div>
  )
}

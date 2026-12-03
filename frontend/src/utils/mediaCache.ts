/** Client side of the media cache kept by /sw.js (Cache Storage). */
export const MEDIA_CACHE = 'chatgram-media-v1'

export interface CachedEntry {
  path: string // e.g. /uploads/files/ab12.jpg
  size: number
  cachedAt: number
}

export function mediaCacheSupported(): boolean {
  return 'serviceWorker' in navigator && 'caches' in window && window.isSecureContext
}

export function registerMediaCache() {
  if (!mediaCacheSupported()) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}

export async function listCached(): Promise<CachedEntry[]> {
  if (!('caches' in window)) return []
  const cache = await caches.open(MEDIA_CACHE)
  const keys = await cache.keys()
  const out: CachedEntry[] = []
  for (const req of keys) {
    const res = await cache.match(req)
    if (!res) continue
    let size = Number(res.headers.get('x-size'))
    if (!size) size = (await res.clone().blob()).size
    out.push({ path: new URL(req.url).pathname, size, cachedAt: Number(res.headers.get('x-cached-at')) || 0 })
  }
  return out
}

export async function deleteCached(paths: string[]): Promise<void> {
  if (!('caches' in window) || paths.length === 0) return
  const cache = await caches.open(MEDIA_CACHE)
  await Promise.all(paths.map((p) => cache.delete(p)))
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.()
    return e && e.quota ? { usage: e.usage ?? 0, quota: e.quota } : null
  } catch {
    return null
  }
}

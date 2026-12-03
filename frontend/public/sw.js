/* Chatgram media cache: uploaded files have random, never-reused names, so they can be
   cached forever (cache-first). The Storage Usage page in Settings lists and clears it. */
const CACHE = 'chatgram-media-v1'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/uploads/')) return
  // Video/audio seeking uses Range requests: let the network handle those
  if (req.headers.has('range')) return

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE)
      const hit = await cache.match(url.pathname)
      if (hit) return hit
      const res = await fetch(req)
      if (res.ok && res.status === 200 && res.type === 'basic') {
        try {
          const blob = await res.clone().blob()
          const headers = new Headers(res.headers)
          headers.set('x-cached-at', String(Date.now()))
          headers.set('x-size', String(blob.size))
          await cache.put(url.pathname, new Response(blob, { status: 200, headers }))
        } catch {
          /* quota exceeded etc. */
        }
      }
      return res
    })(),
  )
})

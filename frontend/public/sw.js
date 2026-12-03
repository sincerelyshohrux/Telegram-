/* Chatgram service worker
   - Media cache: uploaded files have random, never-reused names, so they are cached forever
     (cache-first). The Storage Usage page in Settings lists and clears it.
   - App shell: the page and its hashed /assets/ files, so the installed app opens offline.
   - Push notifications while the app is closed. */
const CACHE = 'chatgram-media-v1'
const SHELL = 'chatgram-shell-v1'

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((c) => c.add('/').catch(() => undefined)).then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('chatgram-shell-') && key !== SHELL) await caches.delete(key)
      }
      await self.clients.claim()
    })(),
  )
})

async function mediaResponse(req, url) {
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
}

// Page loads: network first (always the latest version), the cached page when offline
async function pageResponse(req) {
  const cache = await caches.open(SHELL)
  try {
    const res = await fetch(req)
    if (res.ok && res.type === 'basic' && (res.headers.get('content-type') || '').includes('text/html')) {
      await cache.put('/', res.clone())
    }
    return res
  } catch (e) {
    const hit = await cache.match('/')
    if (hit) return hit
    throw e
  }
}

// Built JS/CSS have content hashes in their names: safe to keep
async function assetResponse(req, url) {
  const cache = await caches.open(SHELL)
  const hit = await cache.match(url.pathname)
  if (hit) return hit
  const res = await fetch(req)
  if (res.ok && res.status === 200 && res.type === 'basic') await cache.put(url.pathname, res.clone()).catch(() => undefined)
  return res
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (req.mode === 'navigate') {
    event.respondWith(pageResponse(req))
    return
  }
  // Video/audio seeking uses Range requests: let the network handle those
  if (url.pathname.startsWith('/uploads/') && !req.headers.has('range')) {
    event.respondWith(mediaResponse(req, url))
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(assetResponse(req, url))
  }
})

// --- Push notifications -------------------------------------------------------

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'Chatgram', body: event.data ? event.data.text() : '' }
  }
  const isCall = data.type === 'call'
  event.waitUntil(
    self.registration.showNotification(data.title || 'Chatgram', {
      body: data.body || 'New message',
      tag: data.tag || 'chatgram',
      renotify: true,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      requireInteraction: isCall,
      vibrate: isCall ? [300, 200, 300, 200, 300] : [120],
      data: { url: data.url || '/', chat_id: data.chat_id },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const client = windows.find((c) => new URL(c.url).origin === self.location.origin)
      if (client) {
        await client.focus()
        client.postMessage({ type: 'open-url', url })
        return
      }
      await self.clients.openWindow(url)
    })(),
  )
})

// The browser replaced the subscription: open pages register the new one with the server
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((cs) => cs.forEach((c) => c.postMessage({ type: 'push-resync' }))),
  )
})

const CACHE = 'ritmo-v2'
// Chave pública VAPID (pode ficar no código; a privada fica só na Vercel).
// Tem que ser a mesma de src/push.ts e api/_push.js.
const VAPID_PUBLIC_KEY = 'BJIpfK2Hu_3QFtRH2XAuN0wSp0H06MbQ1iI5W-njukxokt79ahhkl8n_IPBf0zQlOLNj6ucvNWKEsKG_4UHhkzU'

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/','/manifest.webmanifest']))) })
self.addEventListener('activate', (e) => { e.waitUntil(clients.claim()) })
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return
  // Chamadas de API nunca vêm do cache.
  if (new URL(e.request.url).pathname.startsWith('/api/')) return
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r }).catch(() => caches.match(e.request)))
})

/* ---------------- Notificações (Web Push) ---------------- */
self.addEventListener('push', (e) => {
  let data = {}
  try { data = e.data ? e.data.json() : {} } catch { data = { body: e.data ? e.data.text() : '' } }
  const title = data.title || 'Ritmo'
  e.waitUntil(self.registration.showNotification(title, {
    body: data.body || 'Você tem novidade no Ritmo.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || 'ritmo',
    data: { url: data.url || '/' },
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = (e.notification.data && e.notification.data.url) || '/'
  e.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of all) {
      if (new URL(client.url).origin === self.location.origin) {
        await client.focus()
        client.postMessage({ type: 'ritmo-abrir', url })
        return
      }
    }
    await clients.openWindow(url)
  })())
})

// Se o navegador trocar a inscrição, renova com a mesma chave. O app
// re-sincroniza a inscrição com a conta na próxima abertura.
self.addEventListener('pushsubscriptionchange', (e) => {
  const key = Uint8Array.from(
    atob(VAPID_PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/')
      .padEnd(Math.ceil(VAPID_PUBLIC_KEY.length / 4) * 4, '=')),
    (c) => c.charCodeAt(0))
  e.waitUntil(self.registration.pushManager
    .subscribe({ userVisibleOnly: true, applicationServerKey: key })
    .catch(() => {}))
})

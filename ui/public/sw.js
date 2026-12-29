// Recebe os avisos do studio por Web Push e os mostra mesmo com a tela fechada.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

// No iPhone todo push precisa virar notificação, senão o sistema cancela a inscrição.
const ios = /iPhone|iPad/.test(self.navigator.userAgent)

self.addEventListener('push', (e) => {
  const aviso = e.data ? e.data.json() : { title: 'david the studio', body: '' }
  e.waitUntil(
    (async () => {
      const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      if (!ios && janelas.some((j) => j.visibilityState === 'visible' && j.focused)) return
      await self.registration.showNotification(aviso.title, { body: aviso.body, tag: aviso.id, data: aviso, icon: '/icone-192.png' })
    })(),
  )
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const { id, link } = e.notification.data ?? {}
  e.waitUntil(
    (async () => {
      const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const j = janelas[0]
      if (!j) return self.clients.openWindow(link || '/')
      await j.focus()
      j.postMessage({ studioAviso: { id, link } })
    })(),
  )
})

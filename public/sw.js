/* Web Bonding PWA Service Worker: instalación, caché inteligente y notificaciones Web Push reales */
const CACHE = 'wb-panel-v2';
const PRECACHE = ['/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/logoenblanco.png', '/manifest-admin.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(PRECACHE)).catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
    )),
  );
  self.clients.claim();
});

// Network-first para HTML y assets del mismo origen; nunca cachea APIs de Supabase ni POST
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/functions/') || url.pathname.startsWith('/rest/')) return;

  if (req.mode === 'navigate') {
    const fallback = url.pathname.startsWith('/admin') || url.pathname.startsWith('/panel') ? '/admin' : '/';
    event.respondWith(
      fetch(req)
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(req, clone)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match(fallback))),
    );
    return;
  }

  if (/\.(png|jpg|jpeg|webp|svg|woff2|css|js)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const net = fetch(req).then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE).then((c) => c.put(req, clone)).catch(() => {});
          }
          return res;
        }).catch(() => cached);
        return cached || net;
      }),
    );
  }
});

// Notificaciones Web Push entrantes (incluso con la PWA cerrada en iOS 16.4+, Android y Mac)
self.addEventListener('push', (event) => {
  let datos = {};
  try {
    datos = event.data ? event.data.json() : {};
  } catch {
    datos = { titulo: 'Web Bonding', cuerpo: event.data ? event.data.text() : 'Tienes una nueva notificación.' };
  }
  const titulo = datos.titulo || 'Web Bonding · Panel';
  const opciones = {
    body: datos.cuerpo || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: datos.tag || datos.id || 'wb-panel',
    renotify: true,
    data: { url: datos.ruta || '/admin/tareas' },
  };
  event.waitUntil(self.registration.showNotification(titulo, opciones));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destino = (event.notification.data && event.notification.data.url) || '/admin/tareas';
  const urlCompleta = new URL(destino, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ventanas) => {
      for (const v of ventanas) {
        if (v.url.startsWith(self.location.origin) && 'focus' in v) {
          v.navigate(urlCompleta).catch(() => {});
          return v.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(urlCompleta);
      return undefined;
    }),
  );
});

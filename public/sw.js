// Service worker for PWA static asset caching + real-time background Web Push OS notifications.
// Strictly NEVER caches /api/*, /ws*, or live board payloads so data, tokens, and permissions stay fresh.

const CACHE_VERSION = 'nissan-citas-v2';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const FONT_CACHE = `${CACHE_VERSION}-fonts`;

const PRECACHE_URLS = [
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
  '/favicon.ico',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('nissan-citas-') && !key.startsWith(CACHE_VERSION))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isFontRequest(url) {
  return (
    url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com'
  );
}

function isImmutableStaticAsset(url) {
  if (url.origin !== self.location.origin) return false;
  return (
    url.pathname.startsWith('/assets/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.ico') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.woff2') ||
    url.pathname.endsWith('.woff')
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Never intercept API calls, WebSockets, dynamic manifest, or sw.js
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/ws') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/sw.js'
  ) {
    return;
  }

  // Google Fonts: Cache-first with long lifetime
  if (isFontRequest(url)) {
    event.respondWith(
      caches.open(FONT_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req)
            .then((res) => {
              if (res && (res.status === 200 || res.status === 0)) {
                cache.put(req, res.clone()).catch(() => undefined);
              }
              return res;
            })
            .catch(() => cached || Response.error());
        })
      )
    );
    return;
  }

  // Only handle same-origin assets beyond fonts
  if (url.origin !== self.location.origin) return;

  // Navigation requests (HTML shell): Network-first so updates, tokens, and sessions are always current.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() =>
        caches
          .open(STATIC_CACHE)
          .then((cache) => cache.match(req))
          .then((cached) => cached || Response.error())
      )
    );
    return;
  }

  // Static versioned assets & icons: Stale-while-revalidate
  if (isImmutableStaticAsset(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const networkPromise = fetch(req)
            .then((res) => {
              if (res && res.status === 200 && res.type === 'basic') {
                cache.put(req, res.clone()).catch(() => undefined);
              }
              return res;
            })
            .catch(() => cached || Response.error());
          return cached || networkPromise;
        })
      )
    );
  }
});

// Background Web Push: displays real OS notifications even when tab, window, and PWA are closed
self.addEventListener('push', (event) => {
  let payload = null;
  try {
    payload = event.data ? event.data.json() : null;
  } catch {
    const text = event.data ? event.data.text() : '';
    if (text) {
      payload = { title: 'Entregas Nissan', body: text };
    }
  }
  if (!payload || typeof payload.title !== 'string') return;

  const iconUrl = new URL('/pwa-192x192.png', self.location.origin).href;
  const options = {
    body: typeof payload.body === 'string' ? payload.body : '',
    icon: iconUrl,
    badge: iconUrl,
    tag: typeof payload.tag === 'string' ? payload.tag : `nissan-${Date.now()}`,
    renotify: Boolean(payload.renotify),
    requireInteraction: payload.requireInteraction !== false,
    silent: Boolean(payload.silent),
    timestamp: typeof payload.timestamp === 'number' ? payload.timestamp : Date.now(),
    data: payload.data && typeof payload.data === 'object' ? payload.data : {},
    ...(Array.isArray(payload.actions) && payload.actions.length > 0
      ? { actions: payload.actions }
      : {}),
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// Re-subscribe automatically if the browser rotates the push endpoint while closed
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const oldEndpoint = event.oldSubscription ? event.oldSubscription.endpoint : '';
        if (!oldEndpoint) return;
        let nextSub = event.newSubscription || null;
        if (!nextSub) {
          const keyRes = await fetch('/api/push/public-key', { cache: 'no-store' });
          if (!keyRes.ok) return;
          const keyJson = await keyRes.json();
          if (!keyJson || !keyJson.publicKey) return;
          nextSub = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey),
          });
        }
        if (!nextSub) return;
        const json = nextSub.toJSON ? nextSub.toJSON() : nextSub;
        await fetch('/api/push/rotate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ oldEndpoint, subscription: json }),
        });
      } catch {
        // Silent retry next time the user opens the app
      }
    })()
  );
});

async function postActionToOpenClients(action, data, safeOpenUrl) {
  const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (clientList.length === 0) return false;
  let delivered = false;
  if (safeOpenUrl) {
    const targetAbs = new URL(safeOpenUrl, self.location.origin).href;
    for (const client of clientList) {
      if (client.url === targetAbs) {
        client.postMessage({ type: 'NOTIFICATION_ACTION', action, data });
        delivered = true;
      }
    }
  }
  if (!delivered) {
    clientList[0].postMessage({ type: 'NOTIFICATION_ACTION', action, data });
  }
  return true;
}

// Handle direct interactive actions (confirm delivery / release to wash / no wash)
// Works BOTH when the app is open AND when every tab, window, and PWA is completely closed.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const action = typeof event.action === 'string' ? event.action : '';
  const data = event.notification?.data || {};
  const rawOpenUrl = data.openUrl;
  const safeOpenUrl =
    typeof rawOpenUrl === 'string' && rawOpenUrl.startsWith('/') && !rawOpenUrl.startsWith('//')
      ? rawOpenUrl
      : null;

  const isDirectAction =
    action === 'confirm_delivery' || action === 'release_to_wash' || action === 'no_wash';

  event.waitUntil(
    (async () => {
      if (isDirectAction) {
        // Primary path for closed-app & open-app push notifications: execute directly on the server
        if (data.subscriptionId && data.actionSecret && data.fecha && data.slot && data.coneId) {
          try {
            const res = await fetch('/api/push/action', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                subscriptionId: data.subscriptionId,
                actionSecret: data.actionSecret,
                action,
                notificationId: data.notificationId,
                fecha: data.fecha,
                slot: data.slot,
                coneId: data.coneId,
              }),
            });
            if (res.ok) {
              return;
            }
          } catch {
            // Network unreachable — fall back to open client if present
          }
        }

        const delivered = await postActionToOpenClients(action, data, safeOpenUrl);
        if (!delivered) {
          const iconUrl = new URL('/pwa-192x192.png', self.location.origin).href;
          await self.registration.showNotification('No se pudo completar la acción', {
            body: 'Revisa tu conexión e intenta de nuevo desde el tablero.',
            icon: iconUrl,
            badge: iconUrl,
            tag: `nissan-action-err-${data.coneId || 'item'}`,
            data: safeOpenUrl ? { openUrl: safeOpenUrl } : {},
          });
        }
        return;
      }

      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (safeOpenUrl) {
        const targetAbs = new URL(safeOpenUrl, self.location.origin).href;
        for (const client of clientList) {
          if (client.url === targetAbs && 'focus' in client) {
            return client.focus();
          }
        }
      }
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (safeOpenUrl && self.clients.openWindow) {
        return self.clients.openWindow(safeOpenUrl);
      }
      return undefined;
    })()
  );
});

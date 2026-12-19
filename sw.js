const CACHE_NAME = 'megane3-tracker-v1.0.0';

const LOCAL_ASSETS = [
  './',
  './index.html',
  './manifest.json'
];

// Точні URL бібліотек, які підключатимуться в index.html
const CDN_ASSETS = [
  'https://cdn.tailwindcss.com',
  'https://cdn.jsdelivr.net/npm/alpinejs@3.15.12/dist/cdn.min.js',
  'https://cdn.jsdelivr.net/npm/chart.js@4.6.3/dist/chart.umd.min.js',
  'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js'
];

// Допоміжна функція кешування CDN з підтримкою CORS та opaque (no-cors) відповідей
async function cacheExternalUrl(cache, url) {
  try {
    const corsResponse = await fetch(url, { mode: 'cors', cache: 'reload' });
    if (corsResponse && corsResponse.ok) {
      // Якщо був редірект (напр. cdn.tailwindcss.com), зберігаємо чисту відповідь під вихідним URL
      const finalResponse = corsResponse.redirected
        ? new Response(corsResponse.body, {
            status: corsResponse.status,
            statusText: corsResponse.statusText,
            headers: corsResponse.headers
          })
        : corsResponse;
      await cache.put(url, finalResponse);
      return;
    }
  } catch (_) {
    // Ігноруємо CORS-помилку і переходимо до no-cors фолбеку
  }

  try {
    const opaqueResponse = await fetch(url, { mode: 'no-cors', cache: 'reload' });
    if (opaqueResponse && opaqueResponse.type === 'opaque') {
      await cache.put(url, opaqueResponse);
    }
  } catch (err) {
    console.warn('[SW] Не вдалося закешувати CDN ресурс:', url, err);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Обов'язково кешуємо локальні файли
    await cache.addAll(LOCAL_ASSETS);
    // Паралельно кешуємо всі CDN-бібліотеки
    await Promise.allSettled(CDN_ASSETS.map((url) => cacheExternalUrl(cache, url)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key !== CACHE_NAME)
        .map((oldKey) => caches.delete(oldKey))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Перехоплюємо лише GET-запити по HTTP/HTTPS
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Для навігації (відкриття сторінки): спочатку кеш для миттєвого старту, у фоні оновлюємо
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cachedPage =
        (await cache.match(request, { ignoreSearch: true })) ||
        (await cache.match('./index.html')) ||
        (await cache.match('./'));

      const networkPromise = fetch(request)
        .then((networkRes) => {
          if (networkRes && networkRes.ok && !networkRes.redirected) {
            cache.put('./index.html', networkRes.clone());
          }
          return networkRes;
        })
        .catch(() => null);

      if (cachedPage) {
        event.waitUntil(networkPromise);
        return cachedPage;
      }

      const networkRes = await networkPromise;
      return networkRes || new Response('Офлайн: сторінка недоступна в кеші', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    })());
    return;
  }

  // Для статичних ресурсів (скрипти CDN, маніфест, локальні ресурси): Stale-While-Revalidate
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cachedRes = await cache.match(request, { ignoreSearch: false });

    const networkPromise = fetch(request)
      .then((networkRes) => {
        if (
          networkRes &&
          (networkRes.ok || networkRes.type === 'opaque') &&
          !networkRes.redirected
        ) {
          cache.put(request, networkRes.clone());
        }
        return networkRes;
      })
      .catch(() => null);

    if (cachedRes) {
      event.waitUntil(networkPromise);
      return cachedRes;
    }

    const networkRes = await networkPromise;
    return networkRes || Response.error();
  })());
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
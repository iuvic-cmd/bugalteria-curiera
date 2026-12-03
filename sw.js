const CACHE_NAME = 'uchot-v20';
const NETWORK_TIMEOUT_MS = 3000; // дольше ждать сеть не будем: курьеру на слабом интернете важнее открыть приложение
const ASSETS = [
  './',
  './index.html',
  './today.html',
  './fin.html',
  './budget.html',
  './cash.html',
  './stats.html',
  './plan.html',
  './settings.html',
  './css/theme.css',
  './css/components.css',
  './js/lib/storage.js',
  './js/lib/ui.js',
  './js/lib/notify.js',
  './js/lib/guard.js',
  './js/lib/theme.js',
  './js/lib/pin.js',
  './js/lib/backup.js',
  './js/domain/state.js',
  './js/domain/tariff.js',
  './js/domain/orders.js',
  './js/domain/schedule.js',
  './js/domain/migrate.js',
  './js/domain/selectors.js',
  './js/domain/finance-api.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

// Установка: кэшируем файлы по одному, чтобы один недоступный файл не ломал установку
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.all(
        ASSETS.map(url => cache.add(url).catch(err => console.warn('SW: не закэшировано', url, err)))
      ))
      .then(() => self.skipWaiting())
  );
});

// Активация: удаляем старые кэши
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Сеть с таймаутом: ждём ответ NETWORK_TIMEOUT_MS, потом отдаём кэш. Запрос при этом не обрывается:
// когда ответ всё же придёт, он обновит кэш для следующего открытия. Нет кэша — ждём сеть сколько нужно.
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const network = fetch(req, { cache: 'no-cache' }).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(req, copy)).catch(() => {});
      }
      return response;
    });
    const cached = () => caches.match(req, { ignoreSearch: true });
    const timeout = new Promise(resolve => setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS));
    try {
      const first = await Promise.race([network, timeout.then(cached)]);
      if (first) return first;               // сеть успела или в кэше что-то есть
      return await network;                  // кэша нет — ждём сеть
    } catch (e) {
      return (await cached()) || Response.error(); // сеть упала сразу — берём кэш
    }
  })());
  event.waitUntil(Promise.resolve());
});

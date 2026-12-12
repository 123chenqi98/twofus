'use strict';

// Twofus · 两人份 Service Worker
// 职责：应用壳离线缓存、静态资源 SWR、/api 一律不走缓存、通知点击聚焦
const CACHE = 'twofus-v1';
const CORE_ASSETS = ['/', '/styles.css', '/app.js', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // 单项失败不阻断整体安装
      await Promise.all(
        CORE_ASSETS.map((url) => cache.add(url).catch((err) => {
          console.warn('[sw] 预缓存失败', url, err);
        }))
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 接口数据：始终网络，不缓存
  if (url.pathname.startsWith('/api/')) return;

  // 导航请求：network-first，失败回退应用壳
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(() => caches.match('/').then((shell) => shell || caches.match('/index.html')))
    );
    return;
  }

  // 静态资源：stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok && url.origin === self.location.origin) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

// 通知属于哪个空间：从窗口地址的 ?r= 读取并统一大写
function roomCodeOf(clientUrl) {
  try {
    return (new URL(clientUrl).searchParams.get('r') || '').toUpperCase();
  } catch {
    return '';
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const code = String(data.code || '').toUpperCase();
  const target = code ? `/?r=${encodeURIComponent(code)}` : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      const windows = clientList.filter((client) => client && 'focus' in client);
      if (code) {
        // 1. 目标空间已打开：只聚焦那个标签，不改地址
        const opened = windows.find((client) => roomCodeOf(client.url) === code);
        if (opened) return opened.focus();
      } else {
        // 通知未带空间（如测试通知）：聚焦已打开的首页标签
        const home = windows.find((client) => !roomCodeOf(client.url));
        if (home) return home.focus();
      }
      // 2. 目标未打开：新开目标，不劫持其它空间的标签
      return self.clients.openWindow(target);
    })
  );
});

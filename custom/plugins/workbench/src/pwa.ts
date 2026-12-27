/** PWA 应用图标（森林墨绿 + 几何工作台标识，零外部图片依赖）。 */
export const WORKBENCH_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#1f4e46"/>
  <rect x="26" y="26" width="32" height="32" rx="8" fill="#f5f4f0"/>
  <rect x="70" y="26" width="32" height="32" rx="8" fill="#7eb5a6"/>
  <rect x="26" y="70" width="32" height="32" rx="8" fill="#7eb5a6"/>
  <rect x="70" y="70" width="32" height="32" rx="8" fill="#f5f4f0"/>
</svg>`

/** PWA manifest.webmanifest（支持将行动中心/创作中心/画布作为独立窗口打开）。 */
export const WORKBENCH_MANIFEST_JSON = JSON.stringify(
  {
    name: 'WuLi 个人 AI 工作台',
    short_name: 'WuLi AI',
    description: '行动中心、知识库、创作中心与视频创作画布一体化工作台',
    start_url: '/workbench',
    display: 'standalone',
    background_color: '#141413',
    theme_color: '#1f4e46',
    lang: 'zh-CN',
    icons: [
      {
        src: '/workbench-icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any maskable',
      },
    ],
    shortcuts: [
      { name: '行动中心', url: '/workbench' },
      { name: '创作中心', url: '/studio' },
      { name: '视频画布', url: '/canvas' },
    ],
  },
  null,
  2,
)

/**
 * 轻量 Service Worker：
 * 仅对图标与清单做离线缓存，对 API/鉴权请求与动态页面严格走网络优先，绝不缓存敏感数据。
 */
export const WORKBENCH_SW_JS = `const SHELL_CACHE = 'wuli-shell-v1';
const STATIC_ASSETS = ['/workbench-manifest.webmanifest', '/workbench-icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('-api/') || url.pathname.startsWith('/api/')) return;
  if (STATIC_ASSETS.includes(url.pathname)) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
    return;
  }
  event.respondWith(fetch(req).catch(() => caches.match(req)));
});
`

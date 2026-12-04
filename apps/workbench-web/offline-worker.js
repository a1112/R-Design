const shellCache = 'rdesign-workbench-shell-v1';

function workbenchPage(pathname) {
  return pathname === '/' || pathname === '/editor' || /^\/project\/project_[A-Za-z0-9_-]+\/?$/.test(pathname);
}

function shellResource(url) {
  if (url.origin !== self.location.origin || [...url.searchParams.keys()].some(key => !['v', 't', 'import'].includes(key))) return false;
  const name = url.pathname;
  return name === '/@vite/client' || name === '/@react-refresh' ||
    /^\/src\/[A-Za-z0-9_/.\-]+\.(?:tsx?|jsx?|css)$/.test(name) ||
    /^\/assets\/[A-Za-z0-9_.\-]+\.(?:m?js|css)$/.test(name) ||
    /^(?:\/@fs\/.*)?\/node_modules\/\.vite\/workbench-\d+\/deps\/[A-Za-z0-9_.\-]+\.js$/.test(name) ||
    /^\/@fs\/.*\/(?:node_modules\/vite\/dist\/client\/env\.mjs|packages\/(?:annotation-core|canvas-core|protocol)\/src\/[A-Za-z0-9_/.\-]+\.ts)$/.test(name);
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('message', event => {
  const source = event.source?.url && new URL(event.source.url);
  if (!source || source.origin !== self.location.origin || !workbenchPage(source.pathname) || event.data?.type !== 'prepare-workbench-shell' || !Array.isArray(event.data.resources)) return;
  const urls = new Set(event.data.resources.slice(0, 150).filter(value => typeof value === 'string')
    .map(value => new URL(value, self.location.origin)).filter(shellResource).map(url => url.href));
  if (!urls.size) return;
  event.waitUntil((async () => {
    const cache = await caches.open(shellCache);
    const requests = ['/', ...urls].map(url => new Request(url, { cache: 'reload', credentials: 'omit' }));
    // addAll commits the shell and its assets together. The previous copy remains usable on failure.
    await cache.addAll(requests);
  })().catch(() => {}));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const page = request.mode === 'navigate' && workbenchPage(url.pathname);
  if (!page && !shellResource(url)) return;
  event.respondWith(fetch(request).catch(async error => {
    // The precache fetch has no Origin header. Same-origin module fetches do, and Vite varies on it.
    const cached = await (await caches.open(shellCache)).match(page ? '/' : url.href, { ignoreVary: true });
    if (!cached) throw error;
    return cached;
  }));
});

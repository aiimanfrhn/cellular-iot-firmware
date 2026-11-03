/* Service worker for the Embedded C Trainer. vite.config.js fills in the
 * __PLACEHOLDERS__ at build time and writes the result to dist/sw.js.
 *
 *   - The page itself: network first, so a new deploy shows up at once;
 *     the cached copy when offline.
 *   - Built assets (hashed names) and icons: cache first.
 *   - The clang runtime in /clang/: cache first, in its own cache named after
 *     the clang-wasm version, so app deploys do not re-download 28 MB.
 *   - Anything on another origin (Supabase, the CDN) is left alone.
 */
const VERSION = __VERSION__;
const SHELL_CACHE = 'trainer-shell-' + VERSION;
const CLANG_CACHE = 'trainer-clang-' + __CLANG_VERSION__;
const SHELL = __SHELL__;
const CLANG = __CLANG__;

async function cacheMissing(cacheName, urls) {
  const cache = await caches.open(cacheName);
  const missing = [];
  for (const url of urls) if (!(await cache.match(url, { ignoreVary: true }))) missing.push(url);
  await cache.addAll(missing);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await cacheMissing(SHELL_CACHE, SHELL);
    // The page starts loading the compiler before this worker is in control,
    // so fetch it here too (usually straight from the HTTP cache). A failure
    // is not fatal: the fetch handler below caches it on the next load.
    try { await cacheMissing(CLANG_CACHE, CLANG); } catch (_) { /* retried later */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = [SHELL_CACHE, CLANG_CACHE];
    for (const name of await caches.keys()) if (name.startsWith('trainer-') && !keep.includes(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  // ignoreVary: some servers send "Vary: Origin", and module scripts carry an
  // Origin header that the install-time fetch did not, so a Vary-aware match
  // would miss and fall through to the (offline) network. These files are the
  // same whatever the Origin, so matching on the URL alone is safe.
  const hit = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

async function networkFirstPage(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put('/', response.clone());
    return response;
  } catch (error) {
    return (await cache.match('/', { ignoreVary: true })) || Promise.reject(error);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/clang/')) event.respondWith(cacheFirst(request, CLANG_CACHE));
  else if (request.mode === 'navigate') event.respondWith(networkFirstPage(request));
  else if (url.pathname !== '/sw.js') event.respondWith(cacheFirst(request, SHELL_CACHE));
});

/* The page asks whether everything needed offline is cached. */
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'offline-status') return;
  event.waitUntil((async () => {
    const allCached = async (name, urls) => {
      const cache = await caches.open(name);
      for (const url of urls) if (!(await cache.match(url, { ignoreVary: true }))) return false;
      return true;
    };
    let ready = (await allCached(SHELL_CACHE, SHELL)) && (await allCached(CLANG_CACHE, CLANG));
    if (!ready) {   // try to fill the gaps now (needs a connection)
      try { await cacheMissing(SHELL_CACHE, SHELL); await cacheMissing(CLANG_CACHE, CLANG); ready = true; } catch (_) { /* not yet */ }
    }
    event.source && event.source.postMessage({ type: 'offline-status', ready });
  })());
});

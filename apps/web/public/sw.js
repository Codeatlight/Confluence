// Confluence's service worker: keeps the app itself on the device so it opens with no network.
// The boards are not here; they live in IndexedDB and sync over the WebSocket, which this
// worker never touches. Registered as /sw.js?v=<build id>, so every build installs afresh.

const VERSION = new URL(self.location.href).searchParams.get('v') ?? 'dev';
const CACHE = `confluence-${VERSION}`;

/** Pages kept from the start. /open is the board page for boards never opened online here. */
const PAGES = ['/', '/open', '/demo', '/status', '/signin'];
const FILES = ['/manifest.webmanifest', '/icons/192.png', '/icons/512.png', '/icons/maskable-512.png', '/icon.svg'];
/** How long a page request may take before the copy on this device is shown instead. */
const NETWORK_WAIT_MS = 3500;
const BOARD_PATH = /^\/b\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(FILES);
      for (const path of PAGES) await keepPage(cache, path);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('confluence-') && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

// The page sends its address and what it loaded before this worker took over, so that is kept too.
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'keep') return;
  const { page: path, files = [] } = event.data;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await keepFiles(cache, files);
      if (!(await cache.match(path))) await keepPage(cache, path);
    })().catch(() => {
      // The network went away meanwhile. The pages kept at install still open.
    }),
  );
});

/**
 * Keeps a page, after every script, style and font it names: it can't start without them. The
 * page being read may not have loaded them, as /demo changes its address to the board's.
 */
async function keepPage(cache, path) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Could not fetch ${path} (${res.status})`);
  await keepFiles(cache, builtFiles(await res.clone().text()));
  await cache.put(path, res);
}

/**
 * Keeps built files, then those their scripts load later: the card's description editor is only
 * fetched when a card opens, and the first time may be offline. A file's name holds its
 * content's hash, so one that is already kept is always right.
 */
async function keepFiles(cache, urls) {
  const missing = [];
  for (const url of new Set(urls)) if (!(await cache.match(url))) missing.push(url);
  if (!missing.length) return;
  await cache.addAll(missing);
  const later = [];
  for (const url of missing) if (url.endsWith('.js')) later.push(...builtFiles(await (await cache.match(url)).text()));
  await keepFiles(cache, later);
}

/** The built files a page ("/_next/static/…") or a script ("static/chunks/…") names. */
function builtFiles(text) {
  return [...text.matchAll(/["'(](?:\/_next\/)?(static\/[^"'()\s\\]+)/g)].map((match) => `/_next/${match[1]}`);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // The sync server and anything else on another origin go straight to the network.
  if (url.origin !== self.location.origin) return;
  // Accounts and sharing: always live, never kept on the device.
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(page(request, url));
  } else if (url.pathname.startsWith('/_next/static/')) {
    // Built files have the content hash in their names: a kept copy is always right.
    event.respondWith(keptFirst(request));
  } else if (request.headers.get('RSC') === '1' || url.searchParams.has('_rsc')) {
    // Data for in-app navigation. Offline it fails, and Next then loads the page in full,
    // which the navigate branch answers from the cache.
    return;
  } else {
    event.respondWith(networkFirst(request, url.pathname));
  }
});

/** A page: the network when it answers in time, else this device's copy. */
async function page(request, url) {
  const cache = await caches.open(CACHE);
  try {
    const res = await withTimeout(fetch(request), NETWORK_WAIT_MS);
    if (res.ok) await cache.put(url.pathname, res.clone());
    return res;
  } catch {
    const kept = (await cache.match(url.pathname)) ?? (BOARD_PATH.test(url.pathname) ? await cache.match('/open') : undefined);
    return kept ?? (await cache.match('/')) ?? Response.error();
  }
}

async function keptFirst(request) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(request);
  if (kept) return kept;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

async function networkFirst(request, key) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put(key, res.clone());
    return res;
  } catch {
    return (await cache.match(key)) ?? Response.error();
  }
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

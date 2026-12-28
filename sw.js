// ── Timesheet Beta PWA — Service Worker ─────────────────────────────────────
// The beta sits next to the main Timesheet app on the same site, so its cache
// has its own name ("timesheet-beta-vNN") and it only ever deletes its own old
// caches. The number is bumped on every push to main by
// .github/workflows/bump-cache-version.yml, so installed copies update.
// The app shows it as its version: timesheet-beta-v102 is version 1.02.
const CACHE = 'timesheet-beta-v112';
const PREFIX = 'timesheet-beta-';

// App shell + all CDN assets needed to run fully offline
const FILES = [
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  // PDF generation
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.3/jspdf.plugin.autotable.min.js',
  // Spreadsheet export
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  // Zip export
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  // Icons
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.2/css/all.min.css',
];

// Cached too, but an install never fails because of them: 3D for the Pipe layout.
const OPTIONAL_FILES = [
  'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js',
];

function precache() {
  return caches.open(CACHE)
    // cache: 'reload' skips the browser's HTTP cache (GitHub Pages lets it keep
    // files ~10 min), so a new version never stores a stale copy of a file.
    .then(cache => cache.addAll(FILES.map(url => new Request(url, { cache: 'reload' })))
      .then(() => Promise.all(OPTIONAL_FILES.map(url =>
        cache.add(new Request(url, { cache: 'reload' })).catch(() => {})))));
}

// ── Install: pre-cache everything ───────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

// ── Activate: delete this app's old caches (never the main app's) ──────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The main app's service worker clears every cache but its own when it
// updates, and that can include this one. Fill it again (when online) the
// next time the beta is opened, so it keeps working offline.
let refilling = null;
function ensureCache() {
  if (!refilling) {
    refilling = caches.open(CACHE)
      .then(cache => cache.match('./index.html'))
      .then(hit => (hit ? null : precache()))
      .catch(() => {})
      .then(() => { refilling = null; });
  }
  return refilling;
}

// ── Fetch: cache-first for app files, network for everything else ──────────
self.addEventListener('fetch', event => {
  const { request } = event;

  // Leave POSTs (AI Parse / AI Write calls) and other non-GET requests to the
  // browser: they cannot be cached, and an offline fallback to index.html
  // would look like an empty AI reply.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Private and always changing (the automatic backup): never keep a copy.
  if (url.hostname === 'api.github.com' || request.cache === 'no-store') return;

  if (request.mode === 'navigate') event.waitUntil(ensureCache());

  // The folder itself (…/Timesheet_Beta/) is the app page
  const isAppRoot = url.origin === self.location.origin && url.pathname === new URL('./', self.registration.scope).pathname;

  event.respondWith(
    caches.match(isAppRoot ? './index.html' : request).then(cached => {
      if (cached) return cached;

      // Not in cache — try the network then cache the result
      return fetch(request)
        .then(response => {
          // Only cache valid responses
          if (response && response.status === 200 && response.type !== 'opaque') {
            const clone = response.clone();
            caches.open(CACHE).then(cache => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => {
          // Offline and not cached: opening the app gets the app shell; other
          // files (scripts, images) fail normally instead of getting HTML.
          if (request.mode === 'navigate') return caches.match('./index.html');
          return Response.error();
        });
    })
  );
});

// ── Message handler: force update on user confirmation ──────────────────────
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

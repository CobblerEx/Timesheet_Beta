// ── Service Run: offline copy and updates ───────────────────────────────────
// The game sits next to the Timesheet app on the same site, so its cache has
// its own name ("timesheet-beta-vNN", kept from when this page was the beta)
// and it only ever deletes its own old caches. The number is bumped on every
// push to main by .github/workflows/bump-cache-version.yml, so installed
// copies update. It is also the version shown in Settings: v117 is 1.17.
const CACHE = 'timesheet-beta-v119';
const PREFIX = 'timesheet-beta-';

// Everything needed to play offline
const FILES = [
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  // Icons in buttons and menus
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.2/css/all.min.css',
];

// Kept too, but an install never fails because of it
const OPTIONAL_FILES = [
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.2/webfonts/fa-solid-900.woff2',
];

function precache() {
  return caches.open(CACHE)
    // cache: 'reload' skips the browser's HTTP cache (GitHub Pages lets it keep
    // files ~10 min), so a new version never stores a stale copy of a file.
    .then(cache => cache.addAll(FILES.map(url => new Request(url, { cache: 'reload' })))
      .then(() => Promise.all(OPTIONAL_FILES.map(url =>
        cache.add(new Request(url, { cache: 'reload' })).catch(() => {})))));
}

// ── Install: keep a copy of everything ──────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

// ── Activate: delete this game's old caches (never the Timesheet app's) ─────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The Timesheet app's worker clears every cache but its own when it updates,
// and that can include this one. Fill it again (when online) the next time the
// game is opened, so it keeps working offline.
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

// ── Fetch: the kept copy first, then the network ────────────────────────────
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.cache === 'no-store') return;
  if (request.mode === 'navigate') event.waitUntil(ensureCache());

  // The folder itself (…/Timesheet_Beta/) is the game page
  const url = new URL(request.url);
  const isRoot = url.origin === self.location.origin && url.pathname === new URL('./', self.registration.scope).pathname;

  event.respondWith(
    caches.match(isRoot ? './index.html' : request).then(cached => {
      if (cached) return cached;
      return fetch(request)
        .then(response => {
          if (response && response.status === 200 && response.type !== 'opaque') {
            const clone = response.clone();
            caches.open(CACHE).then(cache => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => {
          // Offline and not kept: opening the game still gets the game page;
          // anything else fails normally instead of getting HTML.
          if (request.mode === 'navigate') return caches.match('./index.html');
          return Response.error();
        });
    })
  );
});

// ── Message handler: start a waiting version now ────────────────────────────
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

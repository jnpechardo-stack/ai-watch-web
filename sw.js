// Offline cache for the app files only. After changing any app file run: node test/stamp.js
const VERSION = 'aiwatch-eb434a9798';
const FILES = [
  './', 'index.html', 'theme.css', 'core.js', 'app.js', 'lattice.svg', 'manifest.webmanifest',
  'widget/AIWatchWidget.js', 'widget/AgentCornerWidget.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
  'agents/', 'agents/index.html', 'agents/agents.js', 'agents/agents.css', 'agents/sprites.js',
];
const OWN = new Set(FILES.map((f) => new URL(f, self.location.href).href));
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('aiwatch-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Only listed app files are served from the cache. Everything else, including every GitHub API request
// (which carries the token), goes straight to the network and is never stored here.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  url.search = ''; url.hash = '';
  if (e.request.method !== 'GET' || !OWN.has(url.href)) return;
  e.respondWith(caches.open(VERSION).then((c) => c.match(url.href)).then((hit) => hit || fetch(e.request)));
});

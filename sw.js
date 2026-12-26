// sw.js: the service worker. It saves a copy of the app's files so it opens with no signal.
// Changed any file? Change VERSION, or your phone keeps using the old copy.
const VERSION = 'daily-log-v3';
const FILES = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'app.js', 'analysis.js', 'backup.js', 'compute.js', 'db.js', 'fake.js', 'forms.js', 'health.js', 'insights.js', 'model.js', 'screens.js',
  'settings.js', 'store.js', 'ui.js', 'worker.js'];

self.addEventListener('install', event => event.waitUntil(
  caches.open(VERSION)
    .then(cache => cache.addAll(FILES.map(file => new Request(file, { cache: 'reload' }))))
    .then(() => self.skipWaiting())));

self.addEventListener('activate', event => event.waitUntil(
  caches.keys()
    // Only delete our own old caches: other sites on your github.io address share this space.
    .then(keys => Promise.all(keys.filter(k => k.startsWith('daily-log-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(caches.match(event.request, { ignoreSearch: true }).then(hit => hit ?? fetch(event.request)));
});

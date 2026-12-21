/**
 * eXeViewer - Service Worker
 * Installs the application shell. Course requests and storage belong to the viewer.
 */

// Keep in sync with the version in package.json. The cache name derives from it,
// so bumping this is what makes `activate` purge the previous release's cache.
const SW_VERSION = '4.0.6';

// The cache name also carries the scope path, so several installations on the
// same origin (e.g. `/` and `/exeviewer/`) never share or delete each other's
// cache. Versions never contain '/', and scope paths always start with it.
const CACHE_PREFIX = 'exeviewer-v';
const SCOPE_PATH = new URL(self.registration.scope).pathname;
const CACHE_NAME = `${CACHE_PREFIX}${SW_VERSION}-reader-${SCOPE_PATH}`;

// Files to cache for offline use (app shell)
const APP_SHELL_FILES = [
    './',
    './index.html',
    './css/styles.css',
    './js/app.js',
    './js/i18n.js',
    './js/config.js',
    './js/zip.worker.js',
    './lang/en.json',
    './lang/es.json',
    './img/logo.svg',
    './img/icon.svg',
    './img/favicon.ico',
    './img/icon-72.png',
    './img/icon-96.png',
    './img/icon-128.png',
    './img/icon-144.png',
    './img/icon-152.png',
    './img/icon-192.png',
    './img/icon-384.png',
    './img/icon-512.png',
    './img/icon-maskable-192.png',
    './img/icon-maskable-512.png',
    './manifest.json',
    './vendor/bootstrap/css/bootstrap.min.css',
    './vendor/bootstrap/js/bootstrap.bundle.min.js',
    './vendor/bootstrap-icons/bootstrap-icons.min.css',
    './vendor/bootstrap-icons/fonts/bootstrap-icons.woff2',
    './vendor/bootstrap-icons/fonts/bootstrap-icons.woff',
    './js/course.js',
    './vendor/exelearning/package-reader.min.js',
    './vendor/exelearning/exe-external-media-host.min.js',
    './vendor/exelearning/exe-external-media-child.min.js'
];

// Absolute URLs of the app shell files, without query string
const APP_SHELL_URLS = new Set(APP_SHELL_FILES.map(file => new URL(file, self.location).href));

// An incomplete update must leave the working version installed.
self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE_NAME).then(cache =>
        cache.addAll(APP_SHELL_FILES.map(file => new Request(file, { cache: 'reload' })))
    ));
});

/**
 * Whether a cache is an outdated one that belongs to this installation: an
 * older version for this scope, or a cache from before the name carried the
 * scope (`exeviewer-v4.0.5`), which also held package downloads.
 * @param {string} cacheName
 * @returns {boolean}
 */
function isObsoleteOwnCache(cacheName) {
    if (cacheName === CACHE_NAME || !cacheName.startsWith(CACHE_PREFIX)) {
        return false;
    }
    const scopeStart = cacheName.indexOf('-/');
    return scopeStart === -1 || cacheName.substring(scopeStart + 1) === SCOPE_PATH;
}

self.addEventListener('activate', event => {
    event.waitUntil(caches.keys()
        .then(names => Promise.all(names.filter(isObsoleteOwnCache).map(name => caches.delete(name))))
        .then(() => self.clients.claim()));
});

// Normal updates wait for confirmation. Embed mode only switches when alone.
self.addEventListener('message', event => {
    switch (event.data?.type) {
        case 'SKIP_WAITING':
            // Skip waiting for update
            event.waitUntil(self.skipWaiting());
            break;

        case 'SKIP_WAITING_IF_ALONE':
            // Embed mode, before showing content: activate only when the page
            // asking is the only page of this installation, so no running page
            // is taken over. The reply tells it whether to expect the switch.
            // Only eXeViewer pages count (the scope itself or its index.html),
            // not other pages of the site, such as one embedding eXeViewer when
            // it is installed at the root, nor the content shown in its iframe.
            event.waitUntil(
                self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
                    const appPages = [SCOPE_PATH, SCOPE_PATH + 'index.html'];
                    const others = clients.filter(client =>
                        appPages.includes(new URL(client.url).pathname) &&
                        (!event.source || client.id !== event.source.id));
                    const applied = others.length === 0;
                    if (applied) {
                        self.skipWaiting();
                    }
                    if (event.ports && event.ports[0]) {
                        event.ports[0].postMessage({ applied });
                    }
                })
            );
            break;

    }
});

self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;
    const url = new URL(event.request.url);
    url.search = '';
    url.hash = '';
    if (!APP_SHELL_URLS.has(url.href)) return;

    const cache = caches.open(CACHE_NAME);
    const cached = cache.then(store => store.match(url.href));
    // A deployment can switch to embed mode without a release. Check before restoring a course.
    const config = url.pathname.endsWith('/js/config.js');
    if (config || url.pathname.includes('/lang/')) {
        const refresh = fetch(url.href, { cache: 'no-cache' }).then(async response => {
            if (!response.ok) return (await cached) || response;
            await (await cache).put(url.href, response.clone()).catch(() => {});
            return response;
        }, () => cached);
        event.waitUntil(refresh);
        event.respondWith(config ? refresh : cached.then(response => response || refresh));
    } else {
        event.respondWith(cached.then(response => response || fetch(event.request)));
    }
});

const CACHE_NAME = "massage-by-ash-root-20261223noir";
const STATIC_ASSETS = [
  "./",
  "./index.html",
  "./assets/css/styles.css?v=20261223matte",
  "./assets/css/editorial.css?v=20261223noir",
  "./assets/js/main.js?v=20261223matte",
  "./assets/css/legal.css?v=20261223noir",
  "./styles.css",
  "./app.js",
  "./supabase-config.js",
  "./manifest.webmanifest",
  "./images/logo-clean.png",
  "./images/app-icon.png",
  "./images/background.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key === "massage-by-ash-schedule-v7" || (key.startsWith("massage-by-ash-root-") && key !== CACHE_NAME)).map(key => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET" || new URL(event.request.url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then(response => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

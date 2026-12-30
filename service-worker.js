const CACHE_NAME = "massage-by-ash-root-20261230-v7";
const STATIC_ASSETS = [
  "./",
  "./index.html",
  "./assets/css/styles.css?v=20261229",
  "./assets/js/age-gate.js?v=1",
  "./assets/js/main.js?v=20261228refined",
  "./assets/css/legal.css?v=20261223matte",
  "./assets/css/ash-layout.css?v=13",
  "./logo.webp",
  "./fans.html",
  "./assets/css/fans.css?v=2",
  "./assets/js/fans.js?v=2",
  "./hero-desktop.webp?v=matte1",
  "./hero-mobile.webp?v=matte1",
  "./assets/fonts/CormorantGaramond_400Regular.woff",
  "./assets/fonts/CormorantGaramond_400Regular_Italic.woff",
  "./assets/fonts/CormorantGaramond_700Bold.woff",
  "./assets/fonts/Montserrat_400Regular.woff",
  "./assets/fonts/Montserrat_400Regular_Italic.woff",
  "./assets/fonts/Montserrat_700Bold.woff",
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

  const path = new URL(event.request.url).pathname;
  const fresh = event.request.mode === "navigate" || /\.(?:html|js|css|webmanifest)$/.test(path) || path.endsWith("/");
  event.respondWith(
    fetch(event.request, fresh ? {cache: "no-store"} : undefined)
      .then(response => {
        if (response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy)); }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

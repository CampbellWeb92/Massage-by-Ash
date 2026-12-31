const CACHE_NAME = "massage-by-ash-schedule-spin-v14";
const STATIC_ASSETS = [
  "./",
  "./index.html",
  "./studio.js?v=alerts13",
  "./spin-admin.js?v=alerts13",
  "./spin-alerts.js?v=13",
  "./fans-admin.js?v=20261229sort1",
  "./fans-admin.css?v=20261229sort1",
  "./styles.css?v=lotus2",
  "./app.js?v=alerts13",
  "./supabase-config.js?v=20261223pushnav",
  "./manifest.webmanifest?v=20261228fansv4",
  "./images/app-icon-192.png",
  "./images/app-icon-192.png?v=20261223brand",
  "./notification.wav",
  "./tones/bubbles.wav",
  "./tones/marimba.wav",
  "./tones/trumpet.wav",
  "./tones/crystal.wav",
  "./tones/bells.wav",
  "./images/logo-app.png",
  "./images/logo-app.png?v=20261223brand",
  "./images/logo-transparent.png?v=20261223brand",
  "./images/app-icon.png",
  "./images/app-icon.png?v=20261223brand",
  "./images/background-lotus.webp?v=lotus2"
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
      Promise.all(keys.filter(key => key === "massage-by-ash-schedule-v11" || (key.startsWith("massage-by-ash-schedule-spin-") && key!==CACHE_NAME) || (key.startsWith("massage-by-ash-schedule-20") && key !== CACHE_NAME)).map(key => caches.delete(key)))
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


// The page checks that the installed worker really supports background Web Push.
self.addEventListener("message", event => {
  if (event.data?.type === "MBA_PUSH_CAPABILITY") {
    event.ports[0]?.postMessage({ backgroundPush: true });
  }
});

// Runs independently of any open or signed-in app window.
self.addEventListener("push", event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch (_) {}
  const isTest = !payload.appointmentId && /test/i.test(String(payload.title || ""));
  const appointmentId = payload.appointmentId || payload.data?.appointmentId || null;
  if(payload.category==='fans'||payload.category==='spin'){
    const spin=payload.category==='spin';
    const icon=new URL("images/app-icon-192.png",self.registration.scope).href;
    const title=spin?'Massage by Ash — Spin & Win':'Massage by Ash — Exclusive Gallery';
    event.waitUntil(Promise.all([
      self.registration.showNotification(title,{
        body:payload.body||'Open your schedule for details.',icon,badge:icon,
        data:spin?{spin:true}:{fans:true}
      }),
      self.clients.matchAll({type:'window'}).then(cs=>cs.forEach(c=>c.postMessage({type:'MBA_ACTIVITY',category:payload.category})))
    ]));
    return;
  }
  if(payload.category && !["visit","daily"].includes(payload.category))return;
  if(payload.category){
    event.waitUntil(Promise.all([self.registration.showNotification('Massage by Ash • Schedule',{body:payload.body,tag:payload.category,data:{reminder:true}}),self.clients.matchAll({type:'window'}).then(cs=>cs.forEach(c=>c.postMessage({type:'ASH_ALERT',category:payload.category})))]));return;
  }
  const title = isTest ? "Massage by Ash — Background Push Test" : "Massage by Ash — New Booking";
  // Keep client details off the lock screen. Open the signed-in app to see them.
  const body = isTest ? "Your device received a real background Web Push notification." :
    "A new appointment request has arrived. Open the Schedule app for details.";
  const icon = new URL("images/app-icon-192.png", self.registration.scope).href;
  event.waitUntil(self.registration.showNotification(title, {
    body, icon, badge: icon,
    tag: appointmentId ? "mba-booking-" + appointmentId : (isTest ? "mba-background-test" : "mba-new-booking"),
    renotify: false,
    data: { appointmentId }
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const appointmentId = event.notification.data?.appointmentId || null;
  const scope = new URL(self.registration.scope);
  if(event.notification.data?.fans||event.notification.data?.spin){
    const spin=!!event.notification.data.spin;
    event.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(async clients=>{
      for(const client of clients){const url=new URL(client.url);if(url.origin===scope.origin&&url.pathname.startsWith(scope.pathname)&&"focus" in client){await client.focus();client.postMessage({type:spin?"OPEN_SPIN":"OPEN_FANS_REQUESTS"});return;}}
      return self.clients.openWindow(new URL(spin?"./?spin=1":"./?fans=1",scope).href);
    }));return;
  }
  if(event.notification.data?.reminder){event.waitUntil(self.clients.openWindow(new URL("./?alerts=1",scope).href));return;}
  const target = new URL("./?pending=1", scope);
  if (appointmentId) target.searchParams.set("appointment", appointmentId);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async clientList => {
      for (const client of clientList) {
        const url = new URL(client.url);
        if (url.origin === scope.origin && url.pathname.startsWith(scope.pathname) && "focus" in client) {
          await client.focus();
          client.postMessage({ type: "OPEN_PENDING_BOOKINGS", appointmentId });
          return;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target.href);
    })
  );
});

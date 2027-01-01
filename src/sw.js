/* ==========================================
   APEX 5.2 — SERVICE WORKER

   Caches the application SHELL so APEX opens offline in a browser or as an
   installed PWA / phone app. It does NOT cache or manage user data: every
   record lives in localStorage and IndexedDB, which the service worker
   never touches.

   NETWORK FIRST. Earlier versions answered from the cache first and only
   refreshed it in the background, so after an update the old version showed
   once (or kept showing). Now every request goes to the network first, so a
   new version appears as soon as it is published, and the cache is used only
   when the network is unavailable (offline).

   THE WINDOWS APP. Its files are inside the .exe, so it needs no service
   worker. An old one left behind in its window storage is what kept showing
   the previous version. When this file runs inside the Windows app it clears
   every cache, unregisters itself and reloads the window once. Saved data is
   never touched.

   A cache miss is never served as a successful empty response: if a request
   cannot be satisfied it fails loudly.
   ========================================== */

const APEX_BUILD = "apex-5.8.0";
const SHELL = `${APEX_BUILD}-shell`;
const NATIVE_WINDOW = /(^|\.)tauri\.localhost$/.test(self.location.hostname);

const SHELL_FILES = [
  "./", "./index.html",
  "./core.js", "./quotes.js", "./script.js", "./xp.js",
  "./charts.js", "./tests.js", "./finance.js", "./specialdays.js", "./platform.js",
  "./design.css", "./design-57.css", "./design-58.css", "./dialogs.js", "./nav.js",
  /* 5.8 */
  "./cosmetics58.js", "./targets58.js", "./pdfviewer58.js",
  "./vendor/pdfjs/pdf.min.mjs", "./vendor/pdfjs/pdf.worker.min.mjs",
  "./icons/rewards/forest-64.png", "./icons/rewards/violet-64.png", "./icons/rewards/forest-192.png", "./icons/rewards/violet-192.png",
  "./data57.js", "./home57.js", "./search57.js", "./analytics57.js", "./pages57.js", "./pyq-drive.js", "./native.js", "./alarm.js",
  "./quotes.txt", "./cloud-config.js", "./cloud.js", "./pyq.js", "./progression.js", "./analytics-advanced.js",
  "./icons/rewards/ember-64.png", "./icons/rewards/glacier-64.png", "./icons/rewards/mono-64.png", "./icons/rewards/gold-64.png",
  "./icons/rewards/ember-192.png", "./icons/rewards/glacier-192.png", "./icons/rewards/mono-192.png", "./icons/rewards/gold-192.png",
  "./style.css", "./modules.css", "./mobile.css",
  "./manifest.webmanifest",
  "./icons/apex-192.png", "./icons/apex-512.png", "./icons/apex-180.png"
];

self.addEventListener("install", event => {
  if (NATIVE_WINDOW) { event.waitUntil(self.skipWaiting()); return; }
  event.waitUntil(
    caches.open(SHELL)
      .then(cache => cache.addAll(SHELL_FILES))
      /* A failed precache must not install a half-populated shell. */
      .then(() => self.skipWaiting())
      .catch(err => { console.error("APEX SW: precache failed", err); throw err; })
  );
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    if (NATIVE_WINDOW) {
      await Promise.all((await caches.keys()).map(k => caches.delete(k)));
      await self.clients.claim();
      const windows = await self.clients.matchAll({ type: "window" });
      await self.registration.unregister();
      windows.forEach(w => { try { w.navigate(w.url); } catch (e) { /* the next launch is clean anyway */ } });
      return;
    }
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== SHELL && k.startsWith("apex-")).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (NATIVE_WINDOW || req.method !== "GET") return;

  const url = new URL(req.url);
  /* Other origins (the elevation and weather APIs) are never cached here. */
  if (url.origin !== location.origin) return;

  /* Network first. "no-cache" makes the browser check with the server, so a
     copy held in the ordinary HTTP cache cannot be served as the new version. */
  event.respondWith(
    fetch(new Request(req.url, { cache: "no-cache", credentials: "same-origin" }))
      .then(res => {
        if (res && res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(SHELL).then(c => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then(hit => {
          if (hit) return hit;
          if (req.mode === "navigate") return caches.match("./index.html");
          throw new Error("APEX SW: offline and not cached: " + req.url);
        })
      )
  );
});

self.addEventListener("message", event => {
  if (event.data === "apex-skip-waiting") self.skipWaiting();
});

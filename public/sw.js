// The cache holds the shell so the app starts without a network.
// The network answers first, so edits reach the phone; the cache answers offline.
// API calls always go to the network; paths of a login proxy in front of the app pass through.
const CACHE = "leafdeck-17";
const SHELL = ["./", "style.css", "app.js", "review-session.js", "dom.js", "editor.js", "extra-allowance.js", "quiz-shape.js", "priming-view.js", "tree-view.js", "app-update.js", "extract-model.js", "extract-screen.js", "outbox.js", "offline-session.js", "offline-store.js", "manifest.webmanifest", "icon-180.png", "icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

// Drop caches from older shell versions, then take over open pages.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const path = new URL(event.request.url).pathname;
  if (path.startsWith("/api/") || path.startsWith("/cdn-cgi/")) return;
  if (event.request.method !== "GET") return;
  // The update check asks with no-store. It must see the network, never the stored copy.
  if (event.request.cache === "no-store") return;
  event.respondWith(
    fetch(event.request)
      .then((fresh) => {
        // Keep the newest good copy for offline use.
        if (fresh.ok) {
          const copy = fresh.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
        }
        return fresh;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then((hit) => hit || Response.error())),
  );
});

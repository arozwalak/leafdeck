// The cache holds the shell so the app starts without a network.
// The network answers first, so edits reach the phone; the cache answers offline.
// API calls always go to the network; paths of a login proxy in front of the app pass through.
const CACHE = "leafdeck-21";
// The pictures of the offline batch live in their own cache: the page fills it, the worker only reads it.
const PICTURES = "leafdeck-pictures";
const SHELL = ["./", "style.css", "app.js", "review-session.js", "dom.js", "editor.js", "extra-allowance.js", "quiz-shape.js", "priming-view.js", "tree-view.js", "app-update.js", "extract-model.js", "extract-screen.js", "picture-view.js", "picture-store.js", "picture-dom.js", "settings-model.js", "retention-preview-model.js", "settings-screen.js", "question-types-model.js", "question-types-screen.js", "outbox.js", "offline-session.js", "offline-store.js", "manifest.webmanifest", "icon-180.png", "icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

// Drop caches from older shell versions, then take over open pages.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE && name !== PICTURES).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const path = new URL(event.request.url).pathname;
  if (event.request.method !== "GET") return;
  // The update check and the picture download ask with no-store. They must see the network, never the stored copy.
  if (event.request.cache === "no-store") return;
  // A picture comes from the network. With no connection, or when the server cannot serve it, the saved copy answers.
  if (path.startsWith("/api/picture/")) {
    event.respondWith(
      fetch(event.request)
        .then((fresh) => (fresh.ok ? fresh : caches.open(PICTURES).then((c) => c.match(event.request)).then((hit) => hit || fresh)))
        .catch(() => caches.open(PICTURES).then((c) => c.match(event.request)).then((hit) => hit || Response.error())),
    );
    return;
  }
  if (path.startsWith("/api/") || path.startsWith("/cdn-cgi/")) return;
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

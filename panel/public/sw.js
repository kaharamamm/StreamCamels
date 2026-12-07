// CamelBot panel service worker. It exists so Edge/Chrome can install the panel as an app window.
// It caches nothing: the panel always shows live data from CamelBot.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});

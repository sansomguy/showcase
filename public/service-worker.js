// Retire the previous front end prefetch worker when existing browsers update it.
self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => {
  event.waitUntil(self.registration.unregister());
});

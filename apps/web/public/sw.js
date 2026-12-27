/**
 * SONSEO OS PWA service worker.
 * Cache only explicitly listed static files; never cache documents, API data,
 * authentication responses, redirects, query strings, or private responses.
 */
const SHELL_CACHE = "sonseo-os-shell-v63";
const STATIC_TYPES = new Map([
  ["/styles.css", "text/css"],
  ["/tasks-model.js", "javascript"],
  ["/tasks-board.js", "javascript"],
  ["/tasks-actions.js", "javascript"],
  ["/tasks-demo.js", "javascript"],
  ["/tasks-dial.js", "javascript"],
  ["/tasks-done.js", "javascript"],
  ["/tasks-form-save.js", "javascript"],
  ["/tasks-form.js", "javascript"],
  ["/tasks-html.js", "javascript"],
  ["/tasks-save.js", "javascript"],
  ["/tasks-sync.js", "javascript"],
  ["/tasks-view.js", "javascript"],
  ["/tasks.css", "text/css"],
  ["/now-model.js", "javascript"],
  ["/replan-board.js", "javascript"],
  ["/replan-model.js", "javascript"],
  ["/replan-store.js", "javascript"],
  ["/phone-alarm.js", "javascript"],
  ["/phone-update.js", "javascript"],
  ["/overdue-board.js", "javascript"],
  ["/overdue-model.js", "javascript"],
  ["/now-board.js", "javascript"],
  ["/now-after.js", "javascript"],
  ["/now-finish.js", "javascript"],
  ["/now-hate.js", "javascript"],
  ["/now-html.js", "javascript"],
  ["/now-store.js", "javascript"],
  ["/now-sync.js", "javascript"],
  ["/now-time.js", "javascript"],
  ["/now-timer.js", "javascript"],
  ["/now-view.js", "javascript"],
  ["/now-words.js", "javascript"],
  ["/now.css", "text/css"],
  ["/pixel-plants.js", "javascript"],
  ["/garden-board.js", "javascript"],
  ["/today-model.js", "javascript"],
  ["/today-board.js", "javascript"],
  ["/calendar-model.js", "javascript"],
  ["/weather.js", "javascript"],
  ["/places.js", "javascript"],
  ["/suggest-model.js", "javascript"],
  ["/suggest-board.js", "javascript"],
  ["/calendar-board.js", "javascript"],
  ["/calendar.css", "text/css"],
  ["/memo-model.js", "javascript"],
  ["/memo-media.js", "javascript"],
  ["/memo-tools.js", "javascript"],
  ["/memo-board.js", "javascript"],
  ["/memo-draft.js", "javascript"],
  ["/memo-files.js", "javascript"],
  ["/memo-found.js", "javascript"],
  ["/memo-html.js", "javascript"],
  ["/memo-insert.js", "javascript"],
  ["/memo-page.js", "javascript"],
  ["/memo-search.js", "javascript"],
  ["/memo-suggest.js", "javascript"],
  ["/memo-sync.js", "javascript"],
  ["/memo-touch.js", "javascript"],
  ["/memo-view.js", "javascript"],
  ["/memo-write.js", "javascript"],
  ["/memo.css", "text/css"],
  ["/pixel-ui.js", "javascript"],
  ["/sky.js", "javascript"],
  ["/app.js", "javascript"],
  ["/app-base.js", "javascript"],
  ["/app-chat.js", "javascript"],
  ["/app-event.js", "javascript"],
  ["/app-memory-edit.js", "javascript"],
  ["/app-memory.js", "javascript"],
  ["/app-notify.js", "javascript"],
  ["/app-purpose.js", "javascript"],
  ["/app-recovery.js", "javascript"],
  ["/app-share.js", "javascript"],
  ["/app-status.js", "javascript"],
  ["/app-tabs.js", "javascript"],
  ["/manifest.webmanifest", "json"],
  ["/assets/fonts/title.woff2", "font/woff2"],
  ["/assets/fonts/button.woff2", "font/woff2"],
  ["/assets/icons/nav-today.svg", "image/svg+xml"],
  ["/assets/icons/nav-tasks.svg", "image/svg+xml"],
  ["/assets/icons/nav-calendar.svg", "image/svg+xml"],
  ["/assets/icons/nav-memo.svg", "image/svg+xml"],
  ["/assets/icons/nav-status.svg", "image/svg+xml"],
  ["/assets/icons/moon.svg", "image/svg+xml"],
  ["/assets/icons/dial-on.svg", "image/svg+xml"],
  ["/assets/icons/dial-off.svg", "image/svg+xml"],
  ["/assets/icons/px-today.svg", "image/svg+xml"],
  ["/assets/icons/px-chat.svg", "image/svg+xml"],
  ["/assets/icons/cake.svg", "image/svg+xml"],
  ["/assets/icons/can.svg", "image/svg+xml"],
  ["/assets/icons/cat.svg", "image/svg+xml"],
  ["/assets/icons/cloud.svg", "image/svg+xml"],
  ["/assets/icons/drop.svg", "image/svg+xml"],
  ["/assets/icons/flower.svg", "image/svg+xml"],
  ["/assets/icons/hand.svg", "image/svg+xml"],
  ["/assets/icons/heart.svg", "image/svg+xml"],
  ["/assets/icons/kit.svg", "image/svg+xml"],
  ["/assets/icons/pill.svg", "image/svg+xml"],
  ["/assets/icons/plant-1.svg", "image/svg+xml"],
  ["/assets/icons/plant-2.svg", "image/svg+xml"],
  ["/assets/icons/plant-3.svg", "image/svg+xml"],
  ["/assets/icons/plant-4.svg", "image/svg+xml"],
  ["/assets/icons/plant-5.svg", "image/svg+xml"],
  ["/assets/icons/plant-6.svg", "image/svg+xml"],
  ["/assets/icons/plant-7.svg", "image/svg+xml"],
  ["/assets/icons/plant-8.svg", "image/svg+xml"],
  ["/assets/icons/plant-9.svg", "image/svg+xml"],
  ["/assets/icons/sleep.svg", "image/svg+xml"],
  ["/assets/icons/sparkles.svg", "image/svg+xml"],
  ["/assets/icons/sun.svg", "image/svg+xml"],
  ["/assets/icons/tea.svg", "image/svg+xml"],
  ["/assets/icons/trophy.svg", "image/svg+xml"],
  ["/assets/icons/water.svg", "image/svg+xml"],
  ["/assets/icons/weather-cloud.svg", "image/svg+xml"],
  ["/assets/icons/weather-rain.svg", "image/svg+xml"],
  ["/assets/icons/weather-snow.svg", "image/svg+xml"],
  ["/assets/window.webp", "image/webp"],
  ["/assets/icons/app-192.png", "image/png"],
  ["/assets/icons/app-512.png", "image/png"]
]);

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key.startsWith("sonseo-os-shell-") && key !== SHELL_CACHE)
        .map((key) => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/webhook/")) return;
  if (request.method !== "GET" || url.origin !== self.location.origin || url.search ||
      request.mode === "navigate" || !STATIC_TYPES.has(url.pathname)) return;

  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      const contentType = response.headers.get("content-type") || "";
      const cacheControl = response.headers.get("cache-control") || "";
      if (response.ok && !response.redirected && response.type !== "opaque" &&
          contentType.toLowerCase().includes(STATIC_TYPES.get(url.pathname)) &&
          !/(?:^|,)\s*(?:private|no-store|no-cache)\b/i.test(cacheControl)) {
        const copy = response.clone();
        try {
          const cache = await caches.open(SHELL_CACHE);
          await cache.put(request, copy);
        } catch (_) {
          // A full or unavailable cache must not prevent the network response.
        }
      }
      return response;
    } catch (error) {
      const cache = await caches.open(SHELL_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      throw error;
    }
  })());
});

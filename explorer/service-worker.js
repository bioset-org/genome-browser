/* Cache application assets only. Genomes, URLs and annotation inputs are excluded. */
"use strict";
importScripts("build/offline-assets.js");
const base = new URL("./", self.location),
  prefix = "kmeromics-explorer-app-" + encodeURIComponent(base.pathname) + "-",
  name = prefix + self.EXPLORER_BUILD;
const assets = self.EXPLORER_ASSETS.map((path) => new URL(path, base).href),
  allowed = new Set(assets);
self.addEventListener("install", (event) =>
  event.waitUntil(
    caches
      .open(name)
      .then((cache) => cache.addAll(assets))
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(prefix) && key !== name)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  url.search = "";
  url.hash = "";
  if (event.request.method !== "GET" || !allowed.has(url.href)) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches
            .open(name)
            .then((cache) => cache.put(url.href, copy))
            .catch(() => {});
        }
        return response;
      })
      .catch(() =>
        caches
          .open(name)
          .then((cache) => cache.match(url.href))
          .then((response) => response || Response.error()),
      ),
  );
});

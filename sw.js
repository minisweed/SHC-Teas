/* Lightweight service worker for SHC-Teas (never caches Apps Script API calls) */
var CACHE_NAME = "shc-teas-v16";
var SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./shc-logo.png",
  "./icon-192.png",
  "./icon-512.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(SHELL_ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) { return k !== CACHE_NAME; })
          .map(function (k) { return caches.delete(k); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url = req.url;
  if (url.indexOf("script.google.com") !== -1 ||
      url.indexOf("googleusercontent.com") !== -1 ||
      url.indexOf("stats.json") !== -1 ||
      url.indexOf("config.js") !== -1) {
    return;
  }

  var fetchPromise = req.mode === "navigate" ? fetch(req, { cache: "no-cache" }) : fetch(req);
  event.respondWith(
    fetchPromise.then(function (resp) {
      if (resp && resp.status === 200 && resp.type === "basic") {
        var copy = resp.clone();
        caches.open(CACHE_NAME).then(function (cache) {
          cache.put(req, copy);
        });
      }
      return resp;
    }).catch(function () {
      return caches.match(req);
    })
  );
});

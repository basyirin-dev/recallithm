const CACHE_NAME = "recallithm-shell-v20";

const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/styles.css",
  "/fonts/plus-jakarta-sans-latin.woff2",
  "/fonts/jetbrains-mono-latin.woff2",
  "/theme-init.js",
  "/demo_data.js",
  "/favicon.svg",
  "/manifest.json",
  "/telemetry.js",
  "/app.js",
  "/bank_filters.js",
  "/tools.js",
  "/analytics.js",
  "/fsrs_ui.js",
  "/offline_db.js",
  "/rich_media.js",
  "/vendor/katex/katex.min.css",
  "/vendor/katex/katex.min.js",
  "/vendor/katex/auto-render.min.js",
  "/api/fixture-media/regression-svg",


];

const NETWORK_FIRST_API_PATHS = [
  "/api/bootstrap",
  "/api/coach-snapshot",
  "/api/facets",
  "/api/settings",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) =>
            fetch(url, { cache: "no-cache" }).then((res) => {
              if (res && res.ok) {
                return cache.put(url, res.clone());
              }
              return null;
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isNetworkFirstApi(pathname) {
  return NETWORK_FIRST_API_PATHS.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isHtmlNavigation(request, pathname) {
  return request.mode === "navigate" || pathname === "/" || pathname === "/index.html";
}

function isCacheFirstMediaOrAsset(pathname) {
  if (pathname.startsWith("/api/cb-render/") || pathname.startsWith("/api/fixture-media/")) {
    return true;
  }
  return /\.(?:css|js|mjs|json|png|jpg|jpeg|svg|webp|woff2?|ttf|ico)$/i.test(pathname);
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request, { cache: "no-cache" });
    if (response && response.ok) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached =
      (await cache.match(request)) ||
      (await cache.match("/index.html")) ||
      (await cache.match("/"));
    if (cached) return cached;
    return new Response("Offline", {
      status: 503,
      statusText: "Offline",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

async function networkFirstWithCacheFallback(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response(
      JSON.stringify({
        ok: false,
        offline: true,
        error: "Offline and no cached response available",
      }),
      {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
}

async function staleWhileRevalidate(request, isNavigate) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then((response) => {
      if (response && response.ok) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    return cached;
  }

  const fresh = await networkPromise;
  if (fresh) return fresh;

  if (isNavigate) {
    const shell = (await cache.match("/index.html")) || (await cache.match("/"));
    if (shell) return shell;
  }

  return new Response("Offline", { status: 503, statusText: "Offline" });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (!req || req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) {
    return;
  }

  if (isHtmlNavigation(req, url.pathname)) {
    event.respondWith(networkFirstNavigation(req));
    return;
  }

  if (isNetworkFirstApi(url.pathname)) {
    event.respondWith(networkFirstWithCacheFallback(req));
    return;
  }

  if (isCacheFirstMediaOrAsset(url.pathname)) {
    event.respondWith(staleWhileRevalidate(req, false));
  }
});

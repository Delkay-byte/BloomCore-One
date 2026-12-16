/*
 * MaaCash — per-tab proof-of-possession transport.
 *
 * Ordinary cookies are shared by every tab. This worker gives each tab its own
 * authentication credential without ever persisting a bearer session token.
 *
 * After login the page posts the one-time login token to this worker. The
 * worker generates a non-extractable ECDSA P-256 key pair, exchanges the public
 * JWK for a server-side TabCredential bound to the login's SessionRecord, and
 * discards the login token. Every later same-origin request carries a short
 * proof signed by the private key plus a 120-second route-gating assertion.
 *
 * IndexedDB stores only:
 *   - the non-extractable CryptoKey,
 *   - credentialId / sessionId / module,
 *   - the non-secret assertion and its expiry.
 * It never stores a JWT, bearer token, signing secret or raw key bytes.
 *
 * An XSS on this origin can still use the key through the WebCrypto API while
 * the key handle exists. It cannot export the private key to another origin.
 * CSP, server-side revocation and short proof lifetimes remain essential.
 */

const PROOF_HEADER = "x-bloomcore-tab-proof";
const ASSERTION_HEADER = "x-bloomcore-tab-assertion";
const CLIENT_HEADER = "x-bloomcore-tab-client";
const PATH_HEADER = "x-bloomcore-tab-path";
const REQUEST_ID_HEADER = "x-bloomcore-tab-request-id";
const VERSION = "3-diag";
const diagLog = [];
function diag(entry) {
  try {
    diagLog.push({ t: Date.now(), ...entry });
    if (diagLog.length > 80) diagLog.shift();
  } catch {
    // ignore
  }
}
const DB_NAME = "bloomcore-tab-sessions";
const DB_VERSION = 2;
const STORE = "credentials";
const MAX_MAPPING_AGE_MS = 8 * 60 * 60 * 1000;
const ASSERTION_REFRESH_MARGIN_SECONDS = 25;
// Must match TAB_ASSERTION_POLICY in src/lib/security/tab-assertion.ts.
// An assertion minted under an older policy is transparently re-minted.
const ASSERTION_POLICY = 2;

// Proofs and assertions are checked against server time. A device whose clock
// is behind the server would otherwise fail every proof at once, which looks
// like a sudden logout on refresh or after a completed action. Calibrate to
// the public health response Date header and sign/expire with server time.
const CLOCK_HEALTH_URL = "/api/health";
const CLOCK_SYNC_INTERVAL_MS = 60 * 1000;
const CLOCK_SYNC_TIMEOUT_MS = 3000;
let serverClockOffsetMs = 0;
let clockSyncedAt = 0;
let clockSyncPromise = null;

async function syncServerClock(force = false) {
  const localNow = Date.now();
  if (!force && clockSyncedAt && localNow - clockSyncedAt < CLOCK_SYNC_INTERVAL_MS) {
    return serverClockOffsetMs;
  }
  if (clockSyncPromise) return clockSyncPromise;
  clockSyncPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), CLOCK_SYNC_TIMEOUT_MS);
      const startedAt = Date.now();
      let response;
      try {
        response = await fetch(CLOCK_HEALTH_URL, {
          method: "GET",
          cache: "no-store",
          credentials: "omit",
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      const serverMs = Date.parse(response.headers.get("date") || "");
      if (Number.isFinite(serverMs)) {
        const receivedAt = Date.now();
        const clientAtResponse = Math.round((startedAt + receivedAt) / 2);
        // HTTP Date has one-second resolution; use the middle of that second.
        serverClockOffsetMs = serverMs + 500 - clientAtResponse;
        clockSyncedAt = receivedAt;
      }
    } catch {
      // Keep the previous estimate (or local time) if the probe fails.
    } finally {
      clockSyncPromise = null;
    }
    return serverClockOffsetMs;
  })();
  return clockSyncPromise;
}

function serverNowSeconds() {
  return Math.floor((Date.now() + serverClockOffsetMs) / 1000);
}

// Offline application shell cache. It is namespaced by a non-secret local scope
// (tenant:user) so one account's cached page is never served to another.
const APP_CACHE_PREFIX = "maacash-app-v3:";
const STATIC_CACHE = "maacash-static-v4";
const SCOPE_META_URL = new URL("/__maacash/offline-scope", self.location.origin).href;

let activeOfflineScope = null;
const memory = new Map();

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // Remove the pre-hardening bearer-token store entirely.
      if (db.objectStoreNames.contains("sessions")) db.deleteObjectStore("sessions");
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readPersisted(clientId) {
  if (!clientId) return null;
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(clientId);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } catch {
    return null;
  }
}

async function persist(clientId, mapping) {
  if (!clientId || !mapping) return;
  const db = await openDatabase();
  // Assertions are 120-second route-gating values, not data credentials.
  // Keep them in memory only; IndexedDB stores just the non-extractable key
  // and the non-secret credential/session identifiers.
  const persisted = {
    privateKey: mapping.privateKey,
    credentialId: mapping.credentialId,
    sessionId: mapping.sessionId,
    module: mapping.module,
    savedAt: mapping.savedAt,
  };
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(persisted, clientId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function forget(clientId) {
  if (!clientId) return;
  memory.delete(clientId);
  try {
    const db = await openDatabase();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(clientId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

async function pruneMappings() {
  try {
    const db = await openDatabase();
    const now = Date.now();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const value = cursor.value;
        if (!value || now - Number(value.savedAt || 0) > MAX_MAPPING_AGE_MS) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    for (const [key, value] of memory) {
      if (!value || now - Number(value.savedAt || 0) > MAX_MAPPING_AGE_MS) {
        memory.delete(key);
      }
    }
  } catch {
    // best effort
  }
}

async function mappingFor(clientId, resultingClientId) {
  for (const id of [clientId, resultingClientId]) {
    if (!id) continue;
    if (memory.has(id)) return memory.get(id);
  }
  for (const id of [clientId, resultingClientId]) {
    if (!id) continue;
    const stored = await readPersisted(id);
    if (stored) {
      memory.set(id, stored);
      return stored;
    }
  }
  return null;
}

async function signedProof(mapping, method, path) {
  await syncServerClock(false);
  const ts = serverNowSeconds();
  const nonce = crypto.randomUUID();
  const canonical = [
    "v1",
    mapping.credentialId,
    mapping.sessionId,
    String(ts),
    nonce,
    method.toUpperCase(),
    path,
  ].join("\n");
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    mapping.privateKey,
    new TextEncoder().encode(canonical)
  );
  const proof = {
    v: 1,
    credentialId: mapping.credentialId,
    sessionId: mapping.sessionId,
    ts,
    nonce,
    method: method.toUpperCase(),
    path,
  };
  return `${toBase64Url(new TextEncoder().encode(JSON.stringify(proof)))}.${toBase64Url(
    new Uint8Array(signature)
  )}`;
}

async function refreshAssertion(mapping) {
  try {
    diag({ ev: "refresh-start", now: serverNowSeconds(), exp: mapping.assertionExp || 0 });
    const proof = await signedProof(mapping, "POST", "/api/auth/tab/assertion");
    const response = await fetch("/api/auth/tab/assertion", {
      method: "POST",
      headers: {
        [PROOF_HEADER]: proof,
        [CLIENT_HEADER]: mapping.credentialId,
        [REQUEST_ID_HEADER]: crypto.randomUUID(),
      },
      cache: "no-store",
    });
    diag({ ev: "refresh-response", status: response.status, ok: response.ok });
    if (!response.ok) return null;
    const data = await response.json();
    if (typeof data.assertion !== "string") return null;
    mapping.assertion = data.assertion;
    // Trust the lifetime the server chose: a blocked tenant receives a 15-second
    // assertion so a confirmed payment is visible on the next navigation.
    const ttl = Number(data.assertionExpiresIn);
    const lifetime = Number.isFinite(ttl) && ttl > 0 ? ttl : 90;
    mapping.assertionExp =
      serverNowSeconds() + Math.max(5, lifetime - 5);
    diag({ ev: "refresh-ok", ttl, newExp: mapping.assertionExp });
    return data.assertion;
  } catch (error) {
    diag({ ev: "refresh-error", msg: error instanceof Error ? error.message : "unknown" });
    return null;
  }
}

function assertionPolicyCurrent(assertion) {
  if (typeof assertion !== "string") return false;
  try {
    const encoded = assertion.split(".")[1];
    if (!encoded) return false;
    const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded =
      normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    return Boolean(payload) && payload.pol === ASSERTION_POLICY;
  } catch {
    return false;
  }
}

/**
 * Return this tab's assertion, re-minting it when it is close to expiry OR
 * was signed under an older assertion policy. The re-mint uses the tab proof,
 * so the session survives a policy change without a login.
 */
async function ensureAssertion(mapping) {
  await syncServerClock(false);
  const now = serverNowSeconds();
  if (
    mapping.assertion &&
    Number(mapping.assertionExp || 0) > now + ASSERTION_REFRESH_MARGIN_SECONDS &&
    assertionPolicyCurrent(mapping.assertion)
  ) {
    diag({ ev: "assertion-use", now, exp: mapping.assertionExp || 0, offset: serverClockOffsetMs });
    return mapping.assertion;
  }
  diag({ ev: "assertion-needs-refresh", now, exp: mapping.assertionExp || 0, has: Boolean(mapping.assertion), offset: serverClockOffsetMs });
  return refreshAssertion(mapping);
}

/** The middleware sends stale assertions to the refresh page. */
function staleAssertionRedirect(response) {
  if (![302, 303, 307, 308].includes(response.status)) return false;
  try {
    const location = new URL(
      response.headers.get("location"),
      self.location.origin
    );
    return location.pathname === "/auth/refresh";
  } catch {
    return false;
  }
}

async function bootstrap(sourceId, token) {
  await syncServerClock(true);
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"]
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const response = await fetch("/api/auth/tab/enroll", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ publicKeyJwk: JSON.stringify(publicJwk) }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("enrollment_failed");
  const data = await response.json();
  if (
    typeof data.credentialId !== "string" ||
    typeof data.sessionId !== "string" ||
    typeof data.module !== "string" ||
    typeof data.assertion !== "string"
  ) {
    throw new Error("enrollment_invalid");
  }
  const mapping = {
    privateKey: pair.privateKey,
    credentialId: data.credentialId,
    sessionId: data.sessionId,
    module: data.module,
    assertion: data.assertion,
    assertionExp:
      serverNowSeconds() +
      Math.max(5, (Number(data.assertionExpiresIn) > 0 ? Number(data.assertionExpiresIn) : 90) - 5),
    savedAt: Date.now(),
  };
  // A storage failure is a bootstrap failure: never fall back to memory-only
  // authentication that silently loses isolation on refresh.
  await persist(sourceId, mapping);
  memory.set(sourceId, mapping);
}

function safeScope(scope) {
  return String(scope || "").replace(/[^A-Za-z0-9:_-]/g, "_").slice(0, 180);
}

function appCacheName(scope) {
  return `${APP_CACHE_PREFIX}${safeScope(scope)}`;
}

async function setActiveOfflineScope(scope) {
  const value = typeof scope === "string" ? scope : "";
  activeOfflineScope = value || null;
  try {
    const cache = await caches.open(STATIC_CACHE);
    await cache.put(
      new Request(SCOPE_META_URL),
      new Response(JSON.stringify({ scope: activeOfflineScope }), {
        headers: { "Content-Type": "application/json" },
      })
    );
  } catch {
    // Memory still works for this worker lifetime.
  }
}

async function getActiveOfflineScope() {
  if (activeOfflineScope) return activeOfflineScope;
  try {
    const cache = await caches.open(STATIC_CACHE);
    const response = await cache.match(new Request(SCOPE_META_URL));
    if (!response) return null;
    const data = await response.json();
    activeOfflineScope = typeof data.scope === "string" ? data.scope : null;
  } catch {
    activeOfflineScope = null;
  }
  return activeOfflineScope;
}

function pageKey(url) {
  return new Request(new URL(url.pathname, url.origin));
}

async function cachePage(scope, url, response) {
  if (!scope || !response || !response.ok || response.redirected) return;
  try {
    const cache = await caches.open(appCacheName(scope));
    await cache.put(pageKey(url), response);
  } catch {
    // best effort
  }
}

async function cachedPage(scope, url) {
  if (!scope) return null;
  try {
    const cache = await caches.open(appCacheName(scope));
    return (await cache.match(pageKey(url))) || null;
  } catch {
    return null;
  }
}

async function cacheAsset(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl, self.location.origin);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  try {
    const cache = await caches.open(STATIC_CACHE);
    if (await cache.match(url.href)) return;
    const response = await fetch(new Request(url.href, { credentials: "same-origin" }));
    if (response.ok) await cache.put(url.href, response);
  } catch {
    // best effort
  }
}

/**
 * Cache every Next.js asset referenced by a warmed page. Without this the page
 * HTML could be available offline while its JavaScript chunks were not.
 */
async function warmAssetsFromHtml(response) {
  try {
    const html = await response.text();
    const urls = new Set();
    const pattern = /(?:src|href)="(\/_next\/static\/[^"?#]+[^"]*)"/g;
    let match;
    while ((match = pattern.exec(html)) !== null) urls.add(match[1]);
    await Promise.all(Array.from(urls).map((url) => cacheAsset(url)));
  } catch {
    // best effort
  }
}

async function clearAppCaches() {
  try {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith(APP_CACHE_PREFIX))
        .map((name) => caches.delete(name))
    );
    const staticCache = await caches.open(STATIC_CACHE);
    await staticCache.delete(new Request(SCOPE_META_URL));
  } finally {
    activeOfflineScope = null;
  }
}

function offlineFallbackResponse() {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline setup required</title></head><body style="font-family:system-ui,sans-serif;padding:2rem;line-height:1.5;color:#0f172a"><h1 style="font-size:1.25rem">This device is not ready for offline work</h1><p>MaaCash needs an initial online sign-in and device preparation before it can open without internet.</p><p>Connect to the internet, sign in, and let the device prepare. Saved records already on this device are not deleted.</p></body></html>`,
    {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    }
  );
}

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      await pruneMappings();
      let names = [];
      try {
        names = await caches.keys();
      } catch {
        // Cache inspection is best effort.
      }
      // Only an upgrade from a previous static cache can leave an already-open
      // login tab running chunks whose Server Action ids no longer exist.
      // Reload those tabs once. A first install has no old cache and must not
      // navigate a page that is still being hydrated (this raced the mobile
      // browser tests). Other tabs, including an open checkout, are untouched.
      const upgradingStaticCache = names.some(
        (name) => name === "maacash-static-v2" || name === "maacash-static-v3"
      );
      if (upgradingStaticCache) {
        try {
          const loginPaths = ["/login", "/admin/login", "/platform/login", "/customer/login"];
          const windows = await self.clients.matchAll({
            type: "window",
            includeUncontrolled: true,
          });
          await Promise.all(
            windows.map(async (client) => {
              try {
                const url = new URL(client.url);
                const isLogin = loginPaths.some(
                  (path) => url.pathname === path || url.pathname.startsWith(`${path}/`)
                );
                if (isLogin) await client.navigate(client.url);
              } catch {
                // A closing or cross-origin client is not reloadable.
              }
            })
          );
        } catch {
          // Reloading stale login tabs is best effort.
        }
      }
      try {
        await Promise.all(
          names
            .filter(
              (name) =>
                (name.startsWith("maacash-app-v2:") ||
                  name === "maacash-static-v2" ||
                  name === "maacash-static-v3")
            )
            .map((name) => caches.delete(name))
        );
      } catch {
        // Cache cleanup is best effort.
      }
    })()
  );
});

self.addEventListener("message", (event) => {
  const sourceId = event.source && event.source.id;
  if (!sourceId) return;

  const data = event.data || {};
  if (data.type === "bootstrap" && typeof data.token === "string") {
    event.waitUntil(
      (async () => {
        try {
          await bootstrap(sourceId, data.token);
          event.source.postMessage({ type: "bootstrapped" });
        } catch {
          if (event.source && "postMessage" in event.source) {
            event.source.postMessage({
              type: "bootstrap-failed",
              reason: "session_isolation_unavailable",
            });
          }
        }
      })()
    );
    return;
  }

  if (data.type === "clear") {
    forget(sourceId);
    if (event.source && "postMessage" in event.source) {
      event.source.postMessage({ type: "cleared" });
    }
    return;
  }

  if (data.type === "offline-scope") {
    event.waitUntil(
      setActiveOfflineScope(typeof data.scope === "string" ? data.scope : "")
    );
    return;
  }

  if (data.type === "clear-app-cache") {
    event.waitUntil(
      (async () => {
        await clearAppCaches();
        if (event.source && "postMessage" in event.source) {
          event.source.postMessage({ type: "offline-cache-cleared" });
        }
      })()
    );
    return;
  }

  // Next 16 issues a router RSC refresh after a Server Action revalidates a
  // path. The browser does not expose that fetch to page code before it leaves,
  // so page code asks this worker to sign a proof for the exact method and path.
  // The private key never leaves the worker. A request with no tab mapping gets
  // no proof and fails closed on the server.
  if (data.type === "tab-proof-request") {
    event.waitUntil(
      (async () => {
        const port = event.ports && event.ports[0];
        const requestId = typeof data.requestId === "string" ? data.requestId : "";
        const method = typeof data.method === "string" ? data.method.toUpperCase() : "";
        const path = typeof data.path === "string" ? data.path : "";
        const reply = (payload) => {
          if (port) port.postMessage(payload);
        };
        if (
          !port ||
          !/^(GET|HEAD|POST|PUT|PATCH|DELETE)$/.test(method) ||
          !path.startsWith("/") ||
          path.includes("//")
        ) {
          reply({ type: "tab-proof-response", requestId, proof: null });
          return;
        }
        const mapping = await mappingFor(sourceId, "");
        if (!mapping || !mapping.privateKey) {
          reply({ type: "tab-proof-response", requestId, proof: null });
          return;
        }
        try {
          const proof = await signedProof(mapping, method, path);
          const assertion = await ensureAssertion(mapping);
          reply({
            type: "tab-proof-response",
            requestId,
            proof,
            assertion,
            client: sourceId || mapping.credentialId,
            path,
          });
        } catch {
          reply({ type: "tab-proof-response", requestId, proof: null });
        }
      })()
    );
    return;
  }

  // Re-mint this tab's assertion on request. The proof never leaves the
  // worker; the page only learns whether a fresh assertion is available.
  if (data.type === "refresh-assertion") {
    event.waitUntil(
      (async () => {
        const port = event.ports && event.ports[0];
        const requestId = typeof data.requestId === "string" ? data.requestId : "";
        const reply = (payload) => {
          if (port) port.postMessage(payload);
        };
        const mapping = await mappingFor(sourceId, "");
        if (!mapping || !mapping.privateKey) {
          reply({ type: "refresh-assertion-response", requestId, refreshed: false });
          return;
        }
        const assertion = await refreshAssertion(mapping);
        reply({
          type: "refresh-assertion-response",
          requestId,
          refreshed: Boolean(assertion),
        });
      })()
    );
    return;
  }

  if (data.type === "status") {
    const mapping = memory.get(sourceId);
    if (event.source && "postMessage" in event.source) {
      event.source.postMessage({
        type: "status",
        authenticated: Boolean(mapping && mapping.privateKey),
        offlineScope: activeOfflineScope,
        sw: VERSION,
        diag: diagLog.slice(-24),
      });
    }
  }
});

self.addEventListener("fetch", (event) => {
  let url;
  try {
    url = new URL(event.request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/tab-session-sw.js") return;

  const clientId = event.clientId || "";
  const resultingClientId = event.resultingClientId || "";

  event.respondWith(
    (async () => {
      const mapping = await mappingFor(clientId, resultingClientId);
      diag({
        ev: "fetch-start",
        p: url.pathname,
        m: event.request.method,
        md: event.request.mode,
        c: clientId.slice(0, 8),
        r: resultingClientId.slice(0, 8),
        mp: mapping ? 1 : 0,
        cred: mapping ? mapping.credentialId.slice(0, 6) : "",
      });
      const headers = new Headers(event.request.headers);
      headers.delete(PROOF_HEADER);
      headers.delete(ASSERTION_HEADER);
      headers.delete(CLIENT_HEADER);
      headers.delete(PATH_HEADER);
      headers.delete(REQUEST_ID_HEADER);

      if (mapping) {
        if (resultingClientId) {
          memory.set(resultingClientId, mapping);
          // Persist before the new document starts loading so a worker restart
          // or immediate refresh can recover this tab's key.
          await persist(resultingClientId, mapping);
        }
        if (clientId) memory.set(clientId, mapping);
        try {
          const path = `${url.pathname}${url.search}`;
          headers.set(PROOF_HEADER, await signedProof(mapping, event.request.method, path));
          headers.set(PATH_HEADER, path);
          headers.set(REQUEST_ID_HEADER, crypto.randomUUID());
          const assertion = await ensureAssertion(mapping);
          if (assertion) headers.set(ASSERTION_HEADER, assertion);
        } catch {
          // Fail closed: forward without proof/assertion. Server rejects.
        }
        headers.set(CLIENT_HEADER, clientId || mapping.credentialId);
      }
      headers.set("x-bloomcore-tab-version", VERSION);

      // Chromium permits cloning a navigation request with modified headers.
      // A stricter engine can reject that constructor; fall back to a
      // URL-based same-origin request rather than failing the navigation.
      let forwarded;
      let cloneOk = true;
      if (event.request.mode === "navigate") {
        cloneOk = false;
        forwarded = new Request(event.request.url, {
          method: event.request.method,
          headers,
          credentials: "same-origin",
          redirect: "manual",
          cache: "no-store",
        });
      } else {
        try {
          forwarded = new Request(event.request, { headers });
        } catch {
          cloneOk = false;
          forwarded = new Request(event.request.url, {
            method: "GET",
            headers,
            credentials: "same-origin",
            redirect: "follow",
            cache: "no-store",
          });
        }
      }
      if (event.request.mode === "navigate" || event.request.headers.get("x-maacash-offline-warm") === "1") {
        diag({
          ev: "nav-forward",
          cloneOk,
          hasAssertion: headers.has(ASSERTION_HEADER),
          cloneHeaders: forwarded.headers.has(ASSERTION_HEADER),
          proofLen: (headers.get(PROOF_HEADER) || "").length,
        });
      }

      if (event.request.method !== "GET") return fetch(forwarded);

      // A page fetch issued by prepareOfflineAccess() is not `mode: navigate`.
      // Treat the explicit warm request as a page so its response is cached
      // under the same key a later offline navigation will read.
      const warm = event.request.headers.get("x-maacash-offline-warm") === "1";
      const isNavigation = event.request.mode === "navigate" || warm;
      const isStatic =
        url.pathname.startsWith("/_next/static/") ||
        url.pathname === "/manifest.json" ||
        /\.(?:css|js|mjs|woff2?|ttf|png|jpe?g|svg|webp|ico)$/i.test(url.pathname);

      // App code and branding are shared by every account and contain no user
      // data. Always prefer the network while online: Next.js reuses these
      // chunk URLs across builds, so a permanent cache entry would keep an old
      // client bundle (and its Server Action ids) after a deploy. The cached
      // copy is still the offline fallback.
      if (isStatic && !isNavigation) {
        try {
          const response = await fetch(forwarded);
          if (response.ok) {
            const cache = await caches.open(STATIC_CACHE);
            await cache.put(event.request, response.clone());
          }
          return response;
        } catch {
          const cached = await caches.match(event.request);
          if (cached) return cached;
          throw new Error("offline_static_asset_unavailable");
        }
      }

      if (isNavigation) {
        const requestedScope =
          event.request.headers.get("x-maacash-offline-scope") ||
          (await getActiveOfflineScope());
        try {
          let response = await fetch(forwarded);
          // The tab still holds an assertion from an older policy contract.
          // Re-mint it with the tab proof and replay the navigation once so a
          // policy change never becomes a login loop; a genuinely blocked
          // tenant still ends up at Billing & Plan on the retried request.
          if (staleAssertionRedirect(response) && mapping) {
            const refreshed = await refreshAssertion(mapping);
            if (refreshed) {
              try {
                const retryHeaders = new Headers(headers);
                retryHeaders.set(ASSERTION_HEADER, refreshed);
                retryHeaders.set(
                  PROOF_HEADER,
                  await signedProof(
                    mapping,
                    event.request.method,
                    `${url.pathname}${url.search}`
                  )
                );
                retryHeaders.set(REQUEST_ID_HEADER, crypto.randomUUID());
                response = await fetch(
                  event.request.mode === "navigate"
                    ? new Request(event.request.url, {
                        method: event.request.method,
                        headers: retryHeaders,
                        credentials: "same-origin",
                        redirect: "manual",
                        cache: "no-store",
                      })
                    : new Request(event.request, { headers: retryHeaders })
                );
              } catch {
                // Fall back to the redirect the page can explain.
              }
            }
          }
          diag({
            ev: "nav-response",
            status: response.status,
            type: response.type,
            redirected: response.redirected,
            url: (() => { try { return new URL(response.url).pathname; } catch { return ""; } })(),
            loc: (() => { try { const l = response.headers.get("location"); return l ? new URL(l, self.location.origin).pathname : ""; } catch { return ""; } })(),
          });
          if (response.ok && !response.redirected && requestedScope) {
            await cachePage(requestedScope, url, response.clone());
            if (warm) await warmAssetsFromHtml(response.clone());
          }
          return response;
        } catch {
          const cached = await cachedPage(requestedScope, url);
          if (cached) return cached;
          const login = await cachedPage(
            requestedScope,
            new URL("/login", self.location.origin)
          );
          if (login) return login;
          return offlineFallbackResponse();
        }
      }

      return fetch(forwarded);
    })()
  );
});

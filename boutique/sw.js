// ════════════════════════════════════════════════════════════
// Service Worker — Ferme Oser BOUTIQUE
// À déployer à la racine du site boutique, sous le nom exact "sw.js"
// (même dossier que index.html) — cf. registration: './sw.js', scope './'.
//
// Objectif (CDC §2.3 / §5.1) : fonctionnement hors-ligne PARTIEL —
// la coquille de la boutique (page + polices + SDK Firebase + images
// déjà vues) reste consultable hors-ligne, mais commandes, panier
// serveur, stock, promos, avis, etc. exigent toujours le réseau.
// ════════════════════════════════════════════════════════════

// Incrémenter à CHAQUE mise à jour notable (CDC §5.3).
const CACHE_VERSION = 'v1';
const SHELL_CACHE = `oser-boutique-shell-${CACHE_VERSION}`;
const RUNTIME_CACHE = `oser-boutique-runtime-${CACHE_VERSION}`;
const IMAGE_CACHE = `oser-boutique-images-${CACHE_VERSION}`;

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json'
];

// ── Installation : précache la coquille ──
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.all(
        SHELL_ASSETS.map((url) =>
          cache.add(url).catch((err) => {
            console.warn('[SW boutique] Asset non mis en cache :', url, err);
          })
        )
      )
    )
  );
});

// ── Activation : purge les anciennes versions de TOUS les caches oser-boutique-* ──
self.addEventListener('activate', (event) => {
  const currentCaches = [SHELL_CACHE, RUNTIME_CACHE, IMAGE_CACHE];
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('oser-boutique-') && !currentCaches.includes(key))
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// ── Message : activation immédiate d'une nouvelle version en attente ──
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Domaines/chemins à NE JAMAIS mettre en cache (toujours réseau) :
// Firestore/Auth temps réel + Pages Functions API (stock, commandes,
// paiement, avis, promos...).
const NEVER_CACHE_HOSTS = [
  'firestore.googleapis.com',
  'firebaseio.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebaseappcheck.googleapis.com'
];

function isNeverCache(url) {
  if (url.pathname.startsWith('/api/')) return true;
  return NEVER_CACHE_HOSTS.some((h) => url.hostname.includes(h));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (isNeverCache(url)) return; // laisser passer, aucune interception

  // Navigation (ouverture/rechargement) : réseau d'abord, repli sur
  // le shell caché si hors-ligne.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() =>
        caches.match('./index.html').then((r) => r || caches.match('./'))
      )
    );
    return;
  }

  // Images (produits, illustrations) : stale-while-revalidate — on sert
  // le cache immédiatement si dispo, tout en rafraîchissant en arrière-plan.
  if (req.destination === 'image') {
    event.respondWith(
      caches.open(IMAGE_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const network = fetch(req)
            .then((res) => {
              if (res && res.status === 200) cache.put(req, res.clone());
              return res;
            })
            .catch(() => cached);
          return cached || network;
        })
      )
    );
    return;
  }

  // SDK Firebase (gstatic, versionné dans l'URL) + polices Google Fonts :
  // cache d'abord (contenu versionné/quasi-statique), réseau en repli.
  const isVersionedCdn = url.hostname === 'www.gstatic.com' && url.pathname.includes('/firebasejs/');
  const isFont = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (isVersionedCdn || isFont) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && res.status === 200) cache.put(req, res.clone());
            return res;
          });
        })
      )
    );
    return;
  }

  // Coquille (manifest, page) : cache d'abord avec revalidation réseau.
  if (SHELL_ASSETS.some((a) => url.pathname.endsWith(a.replace('./', '')))) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req)
          .then((res) => {
            caches.open(SHELL_CACHE).then((cache) => cache.put(req, res.clone()));
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
  // Tout le reste : comportement par défaut du navigateur, non intercepté.
});

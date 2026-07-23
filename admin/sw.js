// ════════════════════════════════════════════════════════════
// Service Worker — Ferme Oser ADMIN
// À déployer à la racine du site admin, sous le nom exact "sw.js"
// (même dossier que index.html).
//
// Portée volontairement MINIMALE : l'admin est une app temps réel
// (Firestore onSnapshot, appels API dynamiques). Ce Service Worker
// ne fait QUE mettre en cache la coquille applicative (le shell HTML
// + le manifest) pour permettre une réouverture hors-ligne avec un
// écran de secours. Il ne met JAMAIS en cache :
//   - les requêtes Firebase/Firestore (firestore.googleapis.com,
//     firebaseio.com, identitytoolkit, securetoken...)
//   - les appels aux Pages Functions (/api/*)
//   - lui-même (sw.js) ou manifest.json (gérés par les en-têtes
//     _headers pour revalidation immédiate)
// ════════════════════════════════════════════════════════════

// Incrémenter ce numéro à CHAQUE mise à jour notable du shell
// (cf. CDC §5.3 — versionnement manuel du cache applicatif).
const CACHE_VERSION = 'v1';
const CACHE_NAME = `oser-admin-shell-${CACHE_VERSION}`;

// Coquille applicative : uniquement les fichiers statiques du shell.
// (Les icônes/manifest sont référencés en relatif depuis la racine
// du site admin.)
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png'
];

// ── Installation : précache la coquille, puis passe en attente
// d'activation (l'activation forcée est déclenchée par le message
// SKIP_WAITING envoyé depuis index.html quand une nouvelle version
// est détectée). ──
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // addAll échouerait entièrement si un seul asset est absent :
      // on tente chaque asset séparément pour rester tolérant.
      Promise.all(
        SHELL_ASSETS.map((url) =>
          cache.add(url).catch((err) => {
            console.warn('[SW admin] Asset non mis en cache :', url, err);
          })
        )
      )
    )
  );
});

// ── Activation : purge les anciennes versions du cache shell ──
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('oser-admin-shell-') && key !== CACHE_NAME)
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

// Domaines à NE JAMAIS intercepter (toujours réseau, jamais de cache) :
// Firebase Auth / Firestore / Storage + Pages Functions API.
const NEVER_CACHE_HOSTS = [
  'firestore.googleapis.com',
  'firebaseio.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebasestorage.googleapis.com',
  'googleapis.com'
];

function isNeverCache(url) {
  if (url.pathname.startsWith('/api/')) return true;
  return NEVER_CACHE_HOSTS.some((h) => url.hostname.includes(h));
}

// ── Fetch : réseau prioritaire pour tout ; repli sur le cache shell
// UNIQUEMENT pour la page HTML elle-même en cas de coupure réseau.
// Aucune réponse dynamique (Firestore/API) n'est jamais mise en cache. ──
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (isNeverCache(url)) return; // laisser passer, pas d'interception

  // Navigation (ouverture/rechargement de la page) : réseau d'abord,
  // repli sur le shell caché si hors-ligne.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() =>
        caches.match('./index.html').then((r) => r || caches.match('./'))
      )
    );
    return;
  }

  // Assets statiques du shell (manifest, icônes) : cache d'abord,
  // avec revalidation réseau en arrière-plan.
  if (SHELL_ASSETS.some((a) => url.pathname.endsWith(a.replace('./', '')))) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req)
          .then((res) => {
            caches.open(CACHE_NAME).then((cache) => cache.put(req, res.clone()));
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
  // Tout le reste (scripts CDN, polices, etc.) : laissé au comportement
  // par défaut du navigateur, non intercepté.
});

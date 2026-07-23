# Organisation de ce dépôt

Deux dossiers = deux projets Cloudflare Pages distincts. Pousse ce dépôt
tel quel sur GitHub, puis connecte **chaque** projet Pages avec le bon
"Root directory" (voir plus bas).

```
.
├── boutique/                  → projet Cloudflare Pages "ferme-oser-boutique"
│   ├── index.html             (ex boutique.html)
│   ├── sw.js                  (Service Worker boutique)
│   ├── wrangler.toml          (config Pages/Wrangler — KV binding)
│   ├── firebase.json          (config Firebase CLI)
│   ├── firestore.rules
│   ├── firestore.indexes.json
│   └── functions/
│       ├── api/               ← 6 endpoints (routes /api/...)
│       └── _lib/              ← modules partagés (préfixe "_" = jamais
│                                 routés en URL, convention Cloudflare Pages)
│
└── admin/                     → projet Cloudflare Pages "ferme-oser-admin"
    ├── index.html             (ex admin.html)
    └── sw.js                  (Service Worker admin — coquille minimale)
```

`admin/` n'a pas de `functions/` : l'admin appelle celles de la boutique à
distance en HTTPS (`https://ferme-oser-boutique.pages.dev/api/...`).

`manifest.json` et les icônes ne sont pas inclus ici (déjà existants côté
serveur) — ajoute-les dans chaque dossier s'ils manquent.

## ⚠️ Icônes et images de marque — placeholders temporaires

`icons/icon-192.png`, `icons/icon-512.png`, `favicon.ico` (admin + boutique)
et `og-image.jpg` (boutique) ont été générés automatiquement en attendant
ton vrai logo — un simple monogramme "FO" sur les couleurs du site
(olive `#6B7A4F` / crème `#FAF8F3`), rien de définitif. Remplace ces
fichiers par ta charte graphique réelle dès que tu l'as, en gardant les
mêmes noms et dimensions (192×192, 512×512, 1200×630 pour og-image.jpg).

## Cloudflare Pages — Root directory à configurer

- Projet **boutique** → Settings → Builds & deployments → Root directory : `boutique`
- Projet **admin** → Settings → Builds & deployments → Root directory : `admin`

## Variables d'environnement (projet boutique uniquement)

Voir `boutique/functions/README.md` pour le détail (`FIREBASE_PROJECT_ID`,
`FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `RESET_CODE_TTL_MIN`) —
à saisir dans Pages → Settings → Environment variables, jamais dans
`wrangler.toml`.

## Déployer les règles Firestore

Depuis `boutique/` (où se trouvent `firebase.json` et `firestore.rules`) :
```bash
firebase login
firebase use --add
firebase deploy --only firestore:rules
```

# functions/ — Cloudflare Pages Functions (Ferme Oser)

## Où déployer

Ce dossier `functions/` va à la **racine du projet Cloudflare Pages de la
boutique** (celui qui répond sur `ferme-oser-boutique.pages.dev`, appelé
aussi bien par `boutique.html` en relatif `/api/...` que par `admin.html`
en absolu `https://ferme-oser-boutique.pages.dev/api/...`). Il n'y a
qu'un seul jeu de Functions, partagé par les deux apps.

## Variables d'environnement à configurer (Pages → Settings → Environment variables)

| Nom | Description |
|---|---|
| `FIREBASE_PROJECT_ID` | ID du projet Firebase (ex: `ferme-oser`) |
| `FIREBASE_CLIENT_EMAIL` | Email du compte de service |
| `FIREBASE_PRIVATE_KEY` | Clé privée PEM du compte de service (les `\n` littéraux sont acceptés) |
| `RESET_CODE_TTL_MIN` | *(optionnel, défaut 15)* durée de validité d'un code de reset, en minutes |

Le compte de service doit avoir au minimum les rôles IAM :
- **Cloud Datastore User** (lecture/écriture Firestore)
- **Firebase Authentication Admin** (recherche de compte + changement de mot de passe)

Créez ce compte dans Google Cloud Console → IAM & Admin → Comptes de
service, générez une clé JSON, puis reportez `client_email` et
`private_key` dans les variables ci-dessus.

## Binding optionnel (rate-limiting)

`RATE_LIMIT_KV` — namespace KV Cloudflare (Pages → Settings → Functions →
KV namespace bindings). Sans ce binding, le rate-limiting est **désactivé
silencieusement** (fail-open) — les fonctions continuent de marcher, mais
sans protection anti-abus. À lier avant mise en production.

## Correspondance avec le CDC / les apps existantes

| Endpoint | Appelé par | Auth requise |
|---|---|---|
| `POST /api/decrementer-stock` | boutique (après commande) | aucune |
| `POST /api/restock-annulation` | admin (annulation/suppression commande) | staff (Bearer idToken) |
| `POST /api/rechercher-client` | boutique (mot de passe oublié, étape 1) | aucune, rate-limitée |
| `POST /api/demander-reset` | admin (génération code de reset) | staff (Bearer idToken) |
| `POST /api/definir-mdp` | boutique (mot de passe oublié, étape 2) | code à usage unique |
| `POST /api/verifier-mdp` | — (retiré, stub 410) | — |

## ⚠️ À tester avant mise en production

Ces fonctions ont été rédigées à partir du contrat exact déjà présent
dans `admin.html` / `boutique.html` / `firestore.rules` (endpoints,
formats de requête/réponse, champs Firestore), mais n'ont **pas pu être
testées contre un vrai projet Firebase** dans cet environnement. Avant
déploiement, testez au minimum :
1. `_diagStock()` (déjà présent dans la console de boutique.html) pour
   vérifier que `/api/decrementer-stock` répond `200 {ok:true}`.
2. Un cycle complet "Reset MDP" depuis l'admin (génération du code) puis
   depuis la boutique (saisie du code + nouveau mot de passe).
3. Une annulation de commande depuis l'admin pour vérifier la
   restitution de stock.

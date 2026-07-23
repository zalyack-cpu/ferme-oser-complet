// functions/_lib/env.js
// Lecture centralisée des secrets/variables d'environnement attendus par
// toutes les Pages Functions. Ces valeurs doivent être configurées comme
// variables/secrets Cloudflare Pages (Project → Settings → Environment
// variables) — JAMAIS commitées dans le dépôt.
//
// Secrets requis (compte de service Firebase — rôles minimum recommandés :
// "Cloud Datastore User" + "Firebase Authentication Admin") :
//   FIREBASE_PROJECT_ID     — ID du projet Firebase (ex: "ferme-oser")
//   FIREBASE_CLIENT_EMAIL   — email du compte de service
//   FIREBASE_PRIVATE_KEY    — clé privée PEM du compte de service (les "\n"
//                             littéraux sont acceptés, voir normalisePrivateKey)
//
// Optionnel :
//   RESET_CODE_TTL_MIN      — durée de validité d'un code de réinitialisation,
//                             en minutes (défaut : 15, cf. CDC et commentaires
//                             admin.html "valable 15 minutes")
//
// Binding optionnel (Pages → Settings → Functions → KV namespace bindings) :
//   RATE_LIMIT_KV           — namespace KV pour le rate-limiting par IP.
//                             En son absence, le rate-limiting est désactivé
//                             (fail-open) plutôt que de bloquer le service —
//                             voir _lib/rate-limit.js.

export class ConfigError extends Error {}

export function getEnv(context) {
  const raw = context.env || {};
  const required = ['FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY'];
  const missing = required.filter((k) => !raw[k]);
  if (missing.length) {
    throw new ConfigError(`Variables d'environnement manquantes : ${missing.join(', ')}`);
  }
  return {
    projectId: raw.FIREBASE_PROJECT_ID,
    clientEmail: raw.FIREBASE_CLIENT_EMAIL,
    privateKey: normalisePrivateKey(raw.FIREBASE_PRIVATE_KEY),
    resetCodeTtlMin: Number(raw.RESET_CODE_TTL_MIN) || 15,
    rateLimitKv: raw.RATE_LIMIT_KV || null,
  };
}

// Cloudflare Pages n'accepte pas toujours les retours à la ligne réels dans
// une variable d'environnement : la clé est souvent collée avec des "\n"
// littéraux. On les convertit ici en vrais retours à la ligne.
function normalisePrivateKey(rawKey) {
  return rawKey.includes('\\n') ? rawKey.replace(/\\n/g, '\n') : rawKey;
}

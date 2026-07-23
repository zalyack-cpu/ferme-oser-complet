// functions/_lib/rate-limit.js
// Rate-limiting simple par adresse IP, basé sur un namespace KV Cloudflare
// (binding RATE_LIMIT_KV — Pages → Settings → Functions → KV namespace
// bindings). Fail-open si le binding n'est pas configuré : le service
// continue de fonctionner sans limitation plutôt que de renvoyer une
// erreur — pensez à lier un namespace KV en production pour une vraie
// protection anti-abus (énumération de numéros de téléphone, brute-force
// de code de réinitialisation...).

export async function checkRateLimit(env, request, { key, max, windowSeconds }) {
  if (!env.rateLimitKv) {
    console.warn('[rate-limit] RATE_LIMIT_KV non lié — rate-limiting désactivé pour', key);
    return { limited: false };
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'inconnu';
  const kvKey = `rl:${key}:${ip}`;
  const raw = await env.rateLimitKv.get(kvKey);
  const count = raw ? parseInt(raw, 10) : 0;
  if (count >= max) {
    return { limited: true };
  }
  // put() réinitialise le TTL à chaque appel : fenêtre glissante simple,
  // suffisante pour ce volume d'usage (pas un compteur à fenêtre fixe
  // parfaitement précis, mais bien assez pour dissuader l'abus).
  await env.rateLimitKv.put(kvKey, String(count + 1), { expirationTtl: windowSeconds });
  return { limited: false };
}

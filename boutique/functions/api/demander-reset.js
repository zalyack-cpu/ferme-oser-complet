// functions/api/demander-reset.js
// Génère un code de réinitialisation de mot de passe à usage unique pour
// un client, à la demande d'un membre du staff authentifié — jamais
// directement par le client. Le code n'est renvoyé qu'à l'agent (jamais
// stocké/renvoyé côté client) : c'est lui qui, après avoir vérifié
// l'identité du client de vive voix, le lui communique (voir
// genererResetClient dans admin.html).
//
// Corps attendu : { tel: string }  (téléphone déjà normalisé côté front,
// sans indicatif pays — voir _telId)
// En-tête requis : Authorization: Bearer <idToken staff>
//
// Stocke le code (haché, jamais en clair) dans password_resets/{tel} avec
// une expiration (15 min par défaut — RESET_CODE_TTL_MIN). Ce document
// n'est accessible en écriture à personne côté règles Firestore
// (allow write: if false) — seul ce compte de service peut y écrire.
//
// Réponse : { ok: true, code: "123456" } | { ok: false, message }

import { commitConditionalUpdate, getDocument } from '../_lib/firestore.js';
import { json, errorResponse } from '../_lib/response.js';
import { getEnv } from '../_lib/env.js';
import { requireStaffAuth, AuthError } from '../_lib/auth.js';

export async function onRequestPost(context) {
  let env;
  try {
    env = getEnv(context);
  } catch (e) {
    console.error('[demander-reset] config:', e.message);
    return errorResponse('Service momentanément indisponible.', 500);
  }

  let staff;
  try {
    staff = await requireStaffAuth(context.request, env);
  } catch (e) {
    if (e instanceof AuthError) return errorResponse(e.message, e.status);
    console.error('[demander-reset] auth:', e.message);
    return errorResponse("Erreur lors de la vérification de l'authentification.", 500);
  }

  let body;
  try {
    body = await context.request.json();
  } catch {
    return errorResponse('Corps de requête JSON invalide.', 400);
  }
  const tel = ((body && body.tel) || '').trim();
  if (!tel) return errorResponse('Le champ "tel" est requis.', 400);

  const code = generateSixDigitCode();
  const codeHash = await sha256Hex(code);
  const expiresAt = new Date(Date.now() + env.resetCodeTtlMin * 60 * 1000);

  try {
    // Écriture inconditionnelle : un nouveau code remplace toujours le
    // précédent pour ce numéro (un seul code valide à la fois).
    const path = `password_resets/${tel}`;
    const existing = await getDocument(env, path);
    await commitConditionalUpdate(
      env,
      path,
      {
        codeHash,
        expiresAt,
        genereParUid: staff.sub,
        genereLe: new Date(),
      },
      existing ? { updateTime: existing.updateTime } : { exists: false }
    );
  } catch (e) {
    console.error('[demander-reset] écriture:', e.message);
    return errorResponse('Erreur lors de la génération du code.', 500);
  }

  return json({ ok: true, code });
}

function generateSixDigitCode() {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  // Modulo léger biais négligeable pour un code à 6 chiffres non
  // cryptographique en soi (protégé par l'expiration + le rate-limit de
  // vérification côté definir-mdp.js, pas par l'entropie seule).
  const n = bytes[0] % 1_000_000;
  return String(n).padStart(6, '0');
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

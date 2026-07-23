// functions/api/definir-mdp.js
// Valide le code de réinitialisation saisi par le client, puis met à jour
// son mot de passe Firebase Auth via l'API Identity Toolkit Admin. Aucune
// authentification requise pour APPELER cet endpoint (le client n'est pas
// encore connecté à ce stade) — la sécurité repose entièrement sur la
// connaissance du code à usage unique généré par le staff (voir
// demander-reset.js), jamais transmis par un autre canal que la vérification
// d'identité manuelle de l'agent.
//
// Corps attendu : { tel, nouveauMotDePasse, resetCode }
// (tel déjà normalisé côté front — voir _telId)
//
// Réponse : { ok: true } | { ok: false, message }
//
// ⚠️ Le nouveau mot de passe transite en clair vers ce serveur (HTTPS,
// same-origin) puis vers l'API Google — même modèle de confiance que le
// SDK Firebase Auth lui-même (voir commentaire boutique.html). Il n'est
// jamais stocké nulle part en clair ni journalisé.

import { getDocument, deleteDocument } from '../_lib/firestore.js';
import { findUserByEmail, setPassword } from '../_lib/identity-toolkit.js';
import { json, errorResponse } from '../_lib/response.js';
import { getEnv } from '../_lib/env.js';
import { checkRateLimit } from '../_lib/rate-limit.js';

const CLIENT_EMAIL_DOMAIN = '@clients.fermeoser.bf';

export async function onRequestPost(context) {
  let env;
  try {
    env = getEnv(context);
  } catch (e) {
    console.error('[definir-mdp] config:', e.message);
    return errorResponse('Service momentanément indisponible.', 500);
  }

  // Anti brute-force sur le code à 6 chiffres : au-delà de quelques
  // tentatives par IP, on bloque même si RATE_LIMIT_KV est configuré.
  const { limited } = await checkRateLimit(env, context.request, {
    key: 'definir-mdp',
    max: 10,
    windowSeconds: 15 * 60,
  });
  if (limited) return errorResponse('Trop de tentatives. Réessayez plus tard.', 429);

  let body;
  try {
    body = await context.request.json();
  } catch {
    return errorResponse('Corps de requête JSON invalide.', 400);
  }
  const tel = ((body && body.tel) || '').trim();
  const nouveauMotDePasse = (body && body.nouveauMotDePasse) || '';
  const resetCode = ((body && body.resetCode) || '').trim();

  if (!tel || !resetCode || !nouveauMotDePasse) {
    return errorResponse('Champs requis manquants (tel, resetCode, nouveauMotDePasse).', 400);
  }
  if (nouveauMotDePasse.length < 8 || !/[A-Za-z]/.test(nouveauMotDePasse) || !/[0-9]/.test(nouveauMotDePasse)) {
    return errorResponse('Le mot de passe doit contenir au moins 8 caractères, avec au moins une lettre et un chiffre.', 400);
  }

  const path = `password_resets/${tel}`;
  let resetDoc;
  try {
    resetDoc = await getDocument(env, path);
  } catch (e) {
    console.error('[definir-mdp] lecture code:', e.message);
    return errorResponse('Erreur lors de la vérification du code.', 500);
  }
  if (!resetDoc) {
    return errorResponse('Code incorrect ou expiré.', 400);
  }

  const expiresAt = resetDoc.fields.expiresAt ? new Date(resetDoc.fields.expiresAt) : null;
  if (!expiresAt || expiresAt.getTime() < Date.now()) {
    await deleteDocument(env, path).catch(() => {});
    return errorResponse('Code incorrect ou expiré.', 400);
  }

  const codeHash = await sha256Hex(resetCode);
  if (codeHash !== resetDoc.fields.codeHash) {
    return errorResponse('Code incorrect ou expiré.', 400);
  }

  const email = tel + CLIENT_EMAIL_DOMAIN;
  try {
    const uid = await findUserByEmail(env, email);
    if (!uid) {
      return errorResponse('Compte introuvable pour ce numéro.', 404);
    }
    await setPassword(env, uid, nouveauMotDePasse);
  } catch (e) {
    console.error('[definir-mdp] mise à jour mot de passe:', e.message);
    return errorResponse('Erreur lors de la mise à jour du mot de passe.', 500);
  }

  // Code à usage unique : on le supprime dès qu'il a servi, qu'il reste
  // ou non du temps sur ses 15 minutes de validité.
  await deleteDocument(env, path).catch((e) => {
    console.warn('[definir-mdp] suppression code (non bloquant):', e.message);
  });

  return json({ ok: true });
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

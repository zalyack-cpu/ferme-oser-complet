// functions/api/rechercher-client.js
// Recherche publique d'un client par numéro de téléphone, utilisée
// uniquement par le flux "mot de passe oublié" de la boutique, AVANT
// authentification. Remplace l'ancienne lecture Firestore publique
// directe par tel (retirée de firestore.rules car elle exposait le
// document client complet et permettait l'énumération de tous les
// numéros sans rate-limit possible côté règles).
//
// Ne renvoie JAMAIS le document complet — uniquement prénom/nom/tel,
// strictement ce qu'il faut pour composer le message WhatsApp vers
// l'admin (voir boutique.html, demanderResetMotDePasse). Rate-limitée
// par IP (voir _lib/rate-limit.js).
//
// Corps attendu : { tel: string }
// Réponse : { found: true, prenom, nom, tel } | { found: false }

import { queryByField } from '../_lib/firestore.js';
import { json, errorResponse } from '../_lib/response.js';
import { getEnv } from '../_lib/env.js';
import { checkRateLimit } from '../_lib/rate-limit.js';

export async function onRequestPost(context) {
  let env;
  try {
    env = getEnv(context);
  } catch (e) {
    console.error('[rechercher-client] config:', e.message);
    return errorResponse('Service momentanément indisponible.', 500);
  }

  const { limited } = await checkRateLimit(env, context.request, {
    key: 'rechercher-client',
    max: 20,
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
  if (!tel) return errorResponse('Le champ "tel" est requis.', 400);

  try {
    // Le champ d'ID document est le téléphone normalisé (_telId côté
    // front) mais certains documents plus anciens portent aussi un champ
    // "telephone" en toutes lettres — on tente les deux noms de champ
    // couramment utilisés dans l'app.
    let matches = await queryByField(env, 'clients', 'tel', tel, 1);
    if (!matches.length) {
      matches = await queryByField(env, 'clients', 'telephone', tel, 1);
    }
    if (!matches.length) {
      return json({ found: false });
    }
    const client = matches[0].fields;
    return json({
      found: true,
      prenom: client.prenom || '',
      nom: client.nom || '',
      tel: client.tel || client.telephone || tel,
    });
  } catch (e) {
    console.error('[rechercher-client] recherche:', e.message);
    return errorResponse('Erreur lors de la recherche.', 500);
  }
}

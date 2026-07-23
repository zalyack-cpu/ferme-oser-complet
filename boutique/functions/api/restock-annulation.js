// functions/api/restock-annulation.js
// Restitue (crédite) le stock des produits d'une commande annulée.
// Symétrique de decrementer-stock.js. Réservé au personnel authentifié
// (jeton Firebase Auth du staff en Authorization: Bearer) — contrairement
// à la décrémentation, la restitution n'est jamais déclenchée
// automatiquement par un visiteur anonyme.
//
// Corps attendu : { ref: string }
//
// Pré-conditions vérifiées :
//   - la commande doit exister et avoir le statut "annulee"
//   - le stock doit avoir été précédemment décrémenté (_stockDeduit: true)
//     sinon il n'y a rien à restituer
//
// Idempotence : verrou optimiste CAS sur `_stockRestitue`, même logique
// que decrementer-stock.js.
//
// Réponse :
//   200 { ok: true }                        — restitution complète
//   200 { ok: true, already: true }         — déjà restitué (idempotent)
//   200 { ok: true, partial: true, echecs } — certains produits non restitués
//   4xx/5xx { ok: false, message }          — erreur

import { getDocument, incrementField, commitConditionalUpdate } from '../_lib/firestore.js';
import { json, errorResponse } from '../_lib/response.js';
import { getEnv } from '../_lib/env.js';
import { requireStaffAuth, AuthError } from '../_lib/auth.js';

export async function onRequestPost(context) {
  let env;
  try {
    env = getEnv(context);
  } catch (e) {
    console.error('[restock-annulation] config:', e.message);
    return errorResponse('Service momentanément indisponible.', 500);
  }

  try {
    await requireStaffAuth(context.request, env);
  } catch (e) {
    if (e instanceof AuthError) return errorResponse(e.message, e.status);
    console.error('[restock-annulation] auth:', e.message);
    return errorResponse("Erreur lors de la vérification de l'authentification.", 500);
  }

  let body;
  try {
    body = await context.request.json();
  } catch {
    return errorResponse('Corps de requête JSON invalide.', 400);
  }
  const ref = ((body && body.ref) || '').trim();
  if (!ref) return errorResponse('Le champ "ref" est requis.', 400);

  let commande;
  try {
    commande = await getDocument(env, `commandes/${ref}`);
  } catch (e) {
    console.error('[restock-annulation] lecture commande:', e.message);
    return errorResponse('Erreur lors de la lecture de la commande.', 500);
  }
  if (!commande) return errorResponse('Commande introuvable pour cette référence.', 404);

  if (commande.fields.statut !== 'annulee') {
    return errorResponse('La commande doit être au statut "annulee" pour restituer son stock.', 409);
  }
  if (commande.fields._stockRestitue === true) {
    return json({ ok: true, already: true });
  }
  if (commande.fields._stockDeduit !== true) {
    // Rien n'a jamais été décrémenté pour cette commande — on marque
    // quand même le verrou pour éviter de repasser par ici inutilement.
    try {
      await commitConditionalUpdate(env, `commandes/${ref}`, { _stockRestitue: true }, {
        updateTime: commande.updateTime,
      });
    } catch (e) {
      console.warn('[restock-annulation] marquage no-op:', e.message);
    }
    return json({ ok: true, already: true });
  }

  const items = Array.isArray(commande.fields.items) ? commande.fields.items : [];
  const echecs = [];
  for (const item of items) {
    const productId = item && item.id;
    const qty = Number(item && item.qty) || 0;
    if (!productId || qty <= 0) {
      echecs.push((item && item.nom) || 'article inconnu');
      continue;
    }
    try {
      await incrementField(env, `produits/${productId}`, 'stock', qty);
    } catch (e) {
      console.warn('[restock-annulation] échec produit', productId, e.message);
      echecs.push(item.nom || productId);
    }
  }

  try {
    const result = await commitConditionalUpdate(env, `commandes/${ref}`, { _stockRestitue: true }, {
      updateTime: commande.updateTime,
    });
    if (result.aborted) {
      return json({ ok: true, already: true });
    }
  } catch (e) {
    console.error('[restock-annulation] marquage commande:', e.message);
    return json({ ok: true, partial: true, echecs: echecs.length ? echecs : ['marquage_commande'] });
  }

  if (echecs.length) {
    return json({ ok: true, partial: true, echecs });
  }
  return json({ ok: true });
}

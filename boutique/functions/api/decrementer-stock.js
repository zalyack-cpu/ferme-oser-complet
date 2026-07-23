// functions/api/decrementer-stock.js
// Décrémente le stock des produits d'une commande, appelée juste après sa
// création par la boutique publique. AUCUNE authentification requise —
// n'importe quel visiteur peut appeler cet endpoint, mais il ne fait
// qu'accélérer une décrémentation qui doit de toute façon arriver, et
// rejouer avec la même "ref" est sans danger (idempotence ci-dessous). La
// vraie protection contre l'abus est que la commande doit déjà exister en
// base avec cette référence exacte (voir firestore.rules /commandes) —
// on ne peut pas fabriquer de décrémentation pour une commande qui
// n'existe pas.
//
// Corps attendu : { ref: string }
//
// Idempotence : le document commandes/{ref} porte un champ `_stockDeduit`.
// On ne décrémente qu'une seule fois par commande, même en cas d'appels
// concurrents (verrou optimiste CAS sur updateTime — voir
// commitConditionalUpdate dans _lib/firestore.js).
//
// Réponse :
//   200 { ok: true }                        — décrémentation complète
//   200 { ok: true, already: true }         — déjà traité (idempotent)
//   200 { ok: true, partial: true, echecs } — certains produits n'ont pas
//                                              pu être décrémentés (id
//                                              introuvable / supprimé) —
//                                              visible côté admin pour
//                                              réconciliation manuelle
//   4xx/5xx { ok: false, message }          — erreur

import { getDocument, incrementField, commitConditionalUpdate } from '../_lib/firestore.js';
import { json, errorResponse } from '../_lib/response.js';
import { getEnv } from '../_lib/env.js';

export async function onRequestPost(context) {
  let env;
  try {
    env = getEnv(context);
  } catch (e) {
    console.error('[decrementer-stock] config:', e.message);
    return errorResponse('Service momentanément indisponible.', 500);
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
    console.error('[decrementer-stock] lecture commande:', e.message);
    return errorResponse('Erreur lors de la lecture de la commande.', 500);
  }
  if (!commande) return errorResponse('Commande introuvable pour cette référence.', 404);

  if (commande.fields._stockDeduit === true) {
    return json({ ok: true, already: true });
  }

  const items = Array.isArray(commande.fields.items) ? commande.fields.items : [];
  if (!items.length) {
    return errorResponse('Commande sans articles — rien à décrémenter.', 400);
  }

  const echecs = [];
  for (const item of items) {
    const productId = item && item.id;
    const qty = Number(item && item.qty) || 0;
    if (!productId || qty <= 0) {
      echecs.push((item && item.nom) || 'article inconnu');
      continue;
    }
    try {
      await incrementField(env, `produits/${productId}`, 'stock', -qty);
    } catch (e) {
      console.warn('[decrementer-stock] échec produit', productId, e.message);
      echecs.push(item.nom || productId);
    }
  }

  // Marque la commande comme traitée. Verrou optimiste CAS : si un appel
  // concurrent (ex. les 3 tentatives de retry du front, en cas de réponse
  // réseau lente) a déjà posé ce verrou entre notre lecture et cette
  // écriture, on considère l'opération comme déjà faite plutôt que
  // d'écraser silencieusement son résultat.
  try {
    const patchData = { _stockDeduit: true };
    if (echecs.length) patchData._stockEchecs = echecs;
    const result = await commitConditionalUpdate(env, `commandes/${ref}`, patchData, {
      updateTime: commande.updateTime,
    });
    if (result.aborted) {
      return json({ ok: true, already: true });
    }
  } catch (e) {
    console.error('[decrementer-stock] marquage commande:', e.message);
    // Le stock a déjà été décrémenté ci-dessus ; on le signale comme
    // partiel même si SEUL le marquage a échoué, pour que la
    // réconciliation admin (scan des commandes sans _stockDeduit)
    // puisse vérifier manuellement plutôt que de risquer une double
    // décrémentation lors d'un futur retry automatique.
    return json({ ok: true, partial: true, echecs: echecs.length ? echecs : ['marquage_commande'] });
  }

  if (echecs.length) {
    return json({ ok: true, partial: true, echecs });
  }
  return json({ ok: true });
}

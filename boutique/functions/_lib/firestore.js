// functions/_lib/firestore.js
// Client REST minimal pour Firestore, utilisé côté serveur (Pages
// Functions) avec un jeton de compte de service. Ces appels CONTOURNENT
// les règles firestore.rules (comme le ferait le SDK Admin) — chaque
// fonction appelante (functions/api/*.js) est donc seule responsable de sa
// propre logique d'autorisation (voir _lib/auth.js pour les endpoints qui
// exigent un membre du staff authentifié).
//
// ⚠️ Implémentation volontairement minimale (pas de vraies transactions
// multi-documents ACID) — voir le commentaire dans decrementer-stock.js
// pour le choix délibéré d'un CAS (compare-and-swap) optimiste sur
// updateTime plutôt qu'une transaction complète. À valider contre
// l'émulateur Firestore avant mise en production.

import { getAccessToken, SCOPES } from './google-auth.js';

function documentsUrl(env) {
  return `https://firestore.googleapis.com/v1/projects/${env.projectId}/databases/(default)/documents`;
}

// Nom de ressource Firestore attendu DANS les corps de requête JSON
// (différent de l'URL HTTPS utilisée pour l'appel lui-même).
function resourceName(env, path) {
  return `projects/${env.projectId}/databases/(default)/documents/${path}`;
}

async function authHeaders(env) {
  const token = await getAccessToken(env, SCOPES.FIRESTORE);
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

// ── Conversion JS <-> format "Value" de l'API REST Firestore ──
export function toFirestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFirestoreValue) } };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) fields[k] = toFirestoreValue(val);
    return { mapValue: { fields } };
  }
  throw new Error('Type non supporté pour Firestore : ' + typeof v);
}

export function fromFirestoreValue(value) {
  if (!value) return null;
  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return parseInt(value.integerValue, 10);
  if ('doubleValue' in value) return value.doubleValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(fromFirestoreValue);
  if ('mapValue' in value) return fromFirestoreFields(value.mapValue.fields || {});
  return null;
}

export function fromFirestoreFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = fromFirestoreValue(v);
  return out;
}

// ── Lecture d'un document unique. Retourne null si absent (404). ──
export async function getDocument(env, path) {
  const headers = await authHeaders(env);
  const res = await fetch(`${documentsUrl(env)}/${path}`, { headers });
  if (res.status === 404) return null;
  const data = await res.json();
  if (!res.ok) throw new Error('Firestore get() : ' + (data.error?.message || res.status));
  return { fields: fromFirestoreFields(data.fields), updateTime: data.updateTime, name: data.name };
}

// ── Mise à jour partielle (PATCH) simple, SANS condition de concurrence.
// À réserver aux écritures où une double exécution n'est pas dangereuse —
// pour tout ce qui touche à l'idempotence (stock, mots de passe), préférer
// commitConditionalUpdate() ci-dessous. ──
export async function patchDocument(env, path, data, fieldPaths) {
  const headers = await authHeaders(env);
  const fields = {};
  for (const [k, v] of Object.entries(data)) fields[k] = toFirestoreValue(v);
  const paths = fieldPaths || Object.keys(data);
  const mask = paths.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&');
  const res = await fetch(`${documentsUrl(env)}/${path}?${mask}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ fields }),
  });
  const out = await res.json();
  if (!res.ok) throw new Error('Firestore patch() : ' + (out.error?.message || res.status));
  return out;
}

// ── Mise à jour conditionnelle (verrou optimiste CAS) : n'applique
// l'écriture QUE si le document n'a pas changé depuis la lecture fournie
// (precondition.updateTime), ou selon precondition.exists. Si un autre
// appel concurrent a déjà modifié le document entre-temps, retourne
// { aborted: true } au lieu d'écraser son travail — c'est le "verrou
// optimiste CAS" mentionné dans les commentaires d'admin.html pour
// _stockDeduit / _stockRestitue. ──
export async function commitConditionalUpdate(env, path, data, precondition) {
  const headers = await authHeaders(env);
  const fields = {};
  for (const [k, v] of Object.entries(data)) fields[k] = toFirestoreValue(v);

  const currentDocument = {};
  if (precondition && precondition.updateTime) currentDocument.updateTime = precondition.updateTime;
  if (precondition && typeof precondition.exists === 'boolean') currentDocument.exists = precondition.exists;

  const res = await fetch(`${documentsUrl(env)}:commit`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      writes: [
        {
          update: { name: resourceName(env, path), fields },
          updateMask: { fieldPaths: Object.keys(data) },
          currentDocument,
        },
      ],
    }),
  });
  const out = await res.json();
  if (res.status === 409 || (out.error && out.error.status === 'FAILED_PRECONDITION')) {
    return { aborted: true };
  }
  if (!res.ok) throw new Error(out.error?.message || `Firestore commit() : ${res.status}`);
  return { aborted: false, result: out };
}

// ── Incrément atomique d'un champ numérique (fieldTransform). Échoue si
// le document n'existe pas (currentDocument.exists = true) — utilisé
// volontairement ainsi pour détecter un produit supprimé/introuvable SANS
// planter le reste de la commande (voir echecs[] dans decrementer-stock.js
// / restock-annulation.js), plutôt que de créer silencieusement un
// document partiel. ──
export async function incrementField(env, path, fieldPath, incrementBy) {
  const headers = await authHeaders(env);
  const res = await fetch(`${documentsUrl(env)}:commit`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      writes: [
        {
          transform: {
            document: resourceName(env, path),
            fieldTransforms: [{ fieldPath, increment: toFirestoreValue(incrementBy) }],
          },
          currentDocument: { exists: true },
        },
      ],
    }),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error?.message || `Firestore incrementField() : ${res.status}`);
  return out;
}

// ── Recherche par valeur exacte d'un champ (utilisée pour retrouver un
// client par téléphone dans rechercher-client.js). Toujours limitée pour
// éviter tout balayage coûteux. ──
export async function queryByField(env, collection, fieldName, value, limit = 1) {
  const headers = await authHeaders(env);
  const body = {
    structuredQuery: {
      from: [{ collectionId: collection }],
      where: {
        fieldFilter: {
          field: { fieldPath: fieldName },
          op: 'EQUAL',
          value: toFirestoreValue(value),
        },
      },
      limit,
    },
  };
  const res = await fetch(`${documentsUrl(env)}:runQuery`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error?.message || `Firestore runQuery() : ${res.status}`);
  return (Array.isArray(out) ? out : [])
    .filter((row) => row.document)
    .map((row) => ({
      fields: fromFirestoreFields(row.document.fields),
      updateTime: row.document.updateTime,
      name: row.document.name,
    }));
}

// ── Suppression d'un document (utilisée pour purger un code de reset
// consommé, cf. definir-mdp.js). ──
export async function deleteDocument(env, path) {
  const headers = await authHeaders(env);
  const res = await fetch(`${documentsUrl(env)}/${path}`, { method: 'DELETE', headers });
  if (res.status === 404 || res.status === 200) return;
  const out = await res.json().catch(() => ({}));
  throw new Error('Firestore delete() : ' + (out.error?.message || res.status));
}

// functions/_lib/auth.js
// Vérification des jetons Firebase Auth ("ID tokens") envoyés par le
// personnel (admin.html) via l'en-tête "Authorization: Bearer <idToken>".
// Implémentation sans dépendance externe (compatible Workers) : le jeton
// est vérifié directement contre les clés publiques Google (JWK), sans
// passer par le SDK Admin (qui suppose un environnement Node.js).
//
// Ne vérifie PAS de rôle précis (admin/agent) — admin.html applique déjà
// ses propres permissions par rôle (hasAccess/ROLES_DEF) avant d'appeler
// ces endpoints ; ce contrôle garantit seulement qu'il s'agit d'un compte
// Firebase Auth valide de CE projet, pas d'un visiteur anonyme ou d'un
// jeton forgé/expiré.

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

// Cache mémoire par isolate Worker (durée de vie alignée sur le max-age
// renvoyé par Google, plafonné à 1h par sécurité).
let _jwksCache = null; // { keys: Map<kid, CryptoKey>, expiresAt }

export class AuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.status = status;
  }
}

export function extractBearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new AuthError("Jeton d'authentification manquant.", 401);
  return match[1];
}

// Vérifie un ID Token Firebase et retourne son payload décodé (dont
// payload.sub = uid Firebase Auth) si valide. Lève AuthError sinon.
export async function verifyFirebaseIdToken(idToken, projectId) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new AuthError('Jeton mal formé.', 401);
  const [encHeader, encPayload, encSig] = parts;

  let header, payload;
  try {
    header = JSON.parse(base64urlDecodeToString(encHeader));
    payload = JSON.parse(base64urlDecodeToString(encPayload));
  } catch {
    throw new AuthError('Jeton illisible.', 401);
  }

  if (payload.aud !== projectId) throw new AuthError('Jeton destiné à un autre projet.', 401);
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new AuthError('Émetteur du jeton invalide.', 401);
  }
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < now) throw new AuthError('Jeton expiré.', 401);
  if (typeof payload.iat !== 'number' || payload.iat > now + 60) {
    throw new AuthError('Jeton horodaté dans le futur.', 401);
  }
  if (!payload.sub) throw new AuthError('Jeton sans sujet (uid).', 401);

  const key = await getPublicKey(header.kid);
  if (!key) throw new AuthError('Clé de vérification introuvable pour ce jeton (kid inconnu).', 401);

  const valid = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    key,
    base64urlToArrayBuffer(encSig),
    new TextEncoder().encode(`${encHeader}.${encPayload}`)
  );
  if (!valid) throw new AuthError('Signature du jeton invalide.', 401);

  return payload;
}

async function getPublicKey(kid) {
  if (!_jwksCache || _jwksCache.expiresAt < Date.now()) {
    const res = await fetch(JWKS_URL);
    const data = await res.json();
    const keys = new Map();
    for (const jwk of data.keys || []) {
      const key = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
      keys.set(jwk.kid, key);
    }
    _jwksCache = { keys, expiresAt: Date.now() + 60 * 60 * 1000 };
  }
  return _jwksCache.keys.get(kid) || null;
}

function base64urlDecodeToString(str) {
  const padLen = (4 - (str.length % 4)) % 4;
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  return atob(b64);
}

function base64urlToArrayBuffer(str) {
  const binary = base64urlDecodeToString(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

// Point d'entrée pratique pour les Functions qui exigent un membre du
// staff authentifié (demander-reset, restock-annulation...).
export async function requireStaffAuth(request, env) {
  const token = extractBearerToken(request);
  return verifyFirebaseIdToken(token, env.projectId);
}

// functions/_lib/google-auth.js
// Authentification "compte de service" Google, SANS dépendance Node — le
// SDK firebase-admin suppose un environnement Node.js et ne tourne pas
// dans le runtime Workers des Cloudflare Pages Functions. On construit et
// signe ici nous-mêmes un JWT d'assertion (RS256) avec l'API Web Crypto
// native, puis on l'échange contre un jeton d'accès OAuth2.
//
// Utilisé pour appeler, depuis le serveur, avec les pleins pouvoirs d'un
// compte de service (ces appels CONTOURNENT les règles Firestore, comme le
// ferait le SDK Admin) :
//   - l'API REST Firestore            (_lib/firestore.js)
//   - l'API Identity Toolkit Admin    (_lib/identity-toolkit.js)

const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export const SCOPES = {
  FIRESTORE: ['https://www.googleapis.com/auth/datastore'],
  IDENTITY_TOOLKIT: ['https://www.googleapis.com/auth/identitytoolkit', 'https://www.googleapis.com/auth/cloud-platform'],
};

// Cache mémoire par isolate Worker — vit tant que l'isolate reste chaud.
// Aucune garantie de persistance entre deux requêtes (cold start), mais
// évite de re-signer un JWT à chaque appel dans le cas fréquent d'un
// isolate réutilisé.
const _tokenCache = new Map(); // "scope1 scope2" -> { token, expiresAt }

export async function getAccessToken(env, scopes) {
  const scopeKey = scopes.join(' ');
  const cached = _tokenCache.get(scopeKey);
  if (cached && cached.expiresAt > Date.now() + 30_000) {
    return cached.token;
  }

  const jwt = await signServiceAccountJWT(env, scopeKey);
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error('Échec obtention jeton Google : ' + (data.error_description || data.error || res.status));
  }
  _tokenCache.set(scopeKey, {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in || 3600) * 1000,
  });
  return data.access_token;
}

async function signServiceAccountJWT(env, scope) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: env.clientEmail,
    scope,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  };
  const encHeader = base64urlFromString(JSON.stringify(header));
  const encClaims = base64urlFromString(JSON.stringify(claims));
  const signingInput = `${encHeader}.${encClaims}`;

  const key = await importPrivateKey(env.privateKey);
  const signature = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    key,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${base64urlFromBuffer(signature)}`;
}

async function importPrivateKey(pem) {
  const pemBody = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const der = base64ToArrayBuffer(pemBody);
  return crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

function base64ToArrayBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function base64urlFromString(str) {
  return base64urlFromBuffer(new TextEncoder().encode(str));
}

function base64urlFromBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

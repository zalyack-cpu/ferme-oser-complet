// functions/_lib/identity-toolkit.js
// Opérations d'administration sur les comptes Firebase Auth, via l'API
// Identity Toolkit (Identity Platform) REST, authentifiée par le jeton
// OAuth2 du compte de service (équivalent de admin.auth().updateUser()
// dans le SDK Admin, mais sans dépendance Node).
//
// Les comptes clients boutique utilisent un email fictif déterministe
// "{telId}@clients.fermeoser.bf" comme identifiant Firebase Auth (aucun
// vrai email collecté) — voir _clientEmail() dans boutique.html. NE JAMAIS
// changer ce domaine sans re-migrer tous les comptes existants.

import { getAccessToken, SCOPES } from './google-auth.js';

const BASE_URL = 'https://identitytoolkit.googleapis.com/v1';

async function authHeaders(env) {
  const token = await getAccessToken(env, SCOPES.IDENTITY_TOOLKIT);
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

// ── Retrouve le localId (uid) Firebase Auth correspondant à un email
// donné. Retourne null si aucun compte ne correspond. ──
export async function findUserByEmail(env, email) {
  const headers = await authHeaders(env);
  const res = await fetch(`${BASE_URL}/projects/${env.projectId}/accounts:lookup`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: [email] }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error('Identity Toolkit lookup() : ' + (data.error?.message || res.status));
  const user = (data.users || [])[0];
  return user ? user.localId : null;
}

// ── Définit un nouveau mot de passe pour un compte, par son localId. ──
export async function setPassword(env, localId, newPassword) {
  const headers = await authHeaders(env);
  const res = await fetch(`${BASE_URL}/projects/${env.projectId}/accounts:update`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ localId, password: newPassword, returnSecureToken: false }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error('Identity Toolkit update() : ' + (data.error?.message || res.status));
  return data;
}

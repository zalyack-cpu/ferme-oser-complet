// functions/_lib/response.js
// Réponses JSON cohérentes avec ce qu'attend le front (_apiPost dans
// boutique.html / admin.html) : toujours un corps JSON, même en erreur,
// avec un champ "ok" et un "message" lisible.

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function errorResponse(message, status = 400, extra = {}) {
  return json({ ok: false, message, ...extra }, status);
}

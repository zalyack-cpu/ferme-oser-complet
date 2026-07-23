// functions/api/verifier-mdp.js
// ⚠️ ENDPOINT RETIRÉ — l'ancien système d'authentification par hash
// (collection clients_auth) a été entièrement remplacé par Firebase Auth
// réel (signInWithEmailAndPassword). firestore.rules ne contient plus
// aucune règle pour /clients_auth/{id} : la collection est purgée et ne
// doit plus être lue ni écrite.
//
// window._callVerifierMdp reste défini dans boutique.html (compatibilité
// historique) mais n'est plus jamais invoqué nulle part dans le code —
// voir le commentaire correspondant dans firestore.rules. Ce fichier n'est
// donc conservé que comme stub inoffensif : si un appel résiduel devait
// malgré tout se produire (ancien cache navigateur, ancienne version
// installée en PWA...), il reçoit une réponse explicite plutôt qu'un 404
// muet ou — pire — une tentative de lire une collection qui n'existe plus.
//
// TODO (nettoyage) : une fois confirmé qu'aucune version en cache n'appelle
// plus cet endpoint, supprimer ce fichier ET la définition de
// window._callVerifierMdp dans boutique.html.

import { errorResponse } from '../_lib/response.js';

export async function onRequestPost() {
  return errorResponse(
    "Cet endpoint a été retiré — l'authentification passe désormais exclusivement par Firebase Auth.",
    410
  );
}

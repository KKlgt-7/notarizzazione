// Identita' di prova del browser (SOLO rete locale): chiave Ed25519 salvata nel localStorage.
// Per la rete pubblica questo modulo si sostituisce con Internet Identity; il registro accetta
// comunque solo i principal autorizzati da un controllore (`autorizza`).
import { Ed25519KeyIdentity } from "@icp-sdk/core/identity";

const CHIAVE = "cybervault-demo:identita-prova";

// persistente = false: il browser non conserva la chiave (finestra privata, memoria bloccata).
export function identitaDiProva(memoria) {
  try {
    const s = memoria.getItem(CHIAVE);
    if (s) return { identita: Ed25519KeyIdentity.fromJSON(s), persistente: true };
  } catch { /* chiave assente o illeggibile: se ne crea una nuova */ }
  const identita = Ed25519KeyIdentity.generate();
  try {
    memoria.setItem(CHIAVE, JSON.stringify(identita.toJSON()));
    return { identita, persistente: true };
  } catch {
    return { identita, persistente: false };
  }
}

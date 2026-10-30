// Accesso con Internet Identity (@icp-sdk/auth 11.0.0). Nessuna chiave privata nel localStorage:
// le credenziali stanno in IndexedDB (default della libreria), lo stato della sessione in `ic-session-state`.
// Il registro accetta comunque solo i principal autorizzati da un controllore (`autorizza`).
import { AuthClient, SessionNotHeldError } from "@icp-sdk/auth/client";

// Chiave Ed25519 di prova delle versioni precedenti della demo: si cancella all'avvio.
const CHIAVE_VECCHIA = "cybervault-demo:identita-prova";

// Senza identityProvider: https://id.ai/authorize e il canister II di mainnet, anche sulla rete locale
// (icp-cli >= 0.2.4). Nessun maxTimeToLive/maxTimeToIdle: valgono i default di II (7 giorni inattivo, 30 totali).
// agentOptions.host: le chiamate di creazione e revoca della delega vanno al canister II di mainnet. Senza,
// su una pagina *.localhost l'agent userebbe http://localhost:8000, dove rdmx6 non esiste. Root key: quella
// di mainnet integrata nell'agent (nessun rootKey, nessun fetch).
const HOST_II = "https://icp-api.io";
export const creaAccesso = () => new AuthClient({ agentOptions: { host: HOST_II } });

// Da chiamare come prima istruzione del gestore del clic, senza await prima: altrimenti Safari blocca il popup.
// Rifiuta se l'utente chiude il popup o l'autenticazione fallisce.
export const accedi = (client) => client.signIn();

export const esci = (client) => client.signOut();

// Identita' della sessione attiva, o null se non c'e' accesso (anche quando la sessione e' di un'altra origine).
export async function identitaAttuale(client) {
  if (!client.isAuthenticated()) return null;
  try { return await client.getIdentity(); }
  catch (err) { if (err instanceof SessionNotHeldError) return null; throw err; }
}

export function rimuoviChiaveVecchia(memoria) {
  try { memoria.removeItem(CHIAVE_VECCHIA); } catch { /* memoria non disponibile: niente da cancellare */ }
}

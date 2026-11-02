// Impronta salata NTC1, identica a scripts/notarizza.py:
//   C = SHA-256(sale || documento), sale casuale di 32 byte.
// Il documento non lascia mai il browser: in rete va solo C.
// Web Crypto non calcola SHA-256 a blocchi, quindi sale e documento stanno in memoria insieme
// (limite MAX_BYTE).

export const VERSIONE = "NTC1";
export const MAX_BYTE = 50 * 1024 * 1024;

export const hex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
export function unhex(s) {
  if (typeof s !== "string" || !/^([0-9a-fA-F]{2})*$/.test(s)) throw new Error("valore esadecimale non valido");
  return Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
}

export async function sha256(...parti) {
  const buf = new Uint8Array(parti.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parti) { buf.set(p, i); i += p.length; }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
}

export const nuovoSale = () => crypto.getRandomValues(new Uint8Array(32));

export async function improntaNTC1(sale, contenuto) {
  if (sale.length !== 32) throw new Error("il sale deve essere di 32 byte");
  if (contenuto.length > MAX_BYTE) throw new Error(`file troppo grande per la demo (massimo ${MAX_BYTE / 1024 / 1024} MB)`);
  return hex(await sha256(sale, contenuto));
}

// Stessi campi della ricevuta di notarizza.py; `canister` e' l'ID del registro.
// Campi facoltativi del fascicolo (solo se indicati; notarizza.py li ignora, nel registro non vanno):
// tipo_documento, approvato_il (AAAA-MM-GG), versione_documento, responsabile, prossimo_riesame (AAAA-MM-GG).
// Sempre in coda e in quest'ordine: senza di essi la ricevuta resta identica byte per byte.
export function ricevutaNTC1({
  documento, sale, impronta, registrazione, canister, tipoDocumento, approvatoIl, versioneDocumento, responsabile, prossimoRiesame,
}) {
  const r = {
    versione: VERSIONE,
    documento,
    salt: hex(sale),
    impronta,
    id: Number(registrazione.id),
    timestamp_ns: BigInt(registrazione.timestamp),
    entryHash: hex(registrazione.entryHash),
    canister,
  };
  if (tipoDocumento) r.tipo_documento = tipoDocumento;
  if (approvatoIl) r.approvato_il = approvatoIl;
  if (versioneDocumento) r.versione_documento = versioneDocumento;
  if (responsabile) r.responsabile = responsabile;
  if (prossimoRiesame) r.prossimo_riesame = prossimoRiesame;
  return r;
}

// JSON con gli interi grandi (timestamp in ns) scritti per esteso, come json.dump di Python.
export function jsonConInteri(obj, spazi = 2) {
  return JSON.stringify(obj, (_, v) => (typeof v === "bigint" ? `__INTERO__${v}` : v), spazi)
    .replace(/"__INTERO__(-?\d+)"/g, "$1");
}

// Legge una ricevuta NTC1 (della demo o di notarizza.py) senza perdere cifre del timestamp.
export function leggiRicevuta(testo) {
  let r;
  try { r = JSON.parse(testo.replace(/("timestamp_ns"\s*:\s*)(-?\d+)/, '$1"$2"')); }
  catch { throw new Error("la ricevuta non e' un file JSON leggibile"); }
  if (r?.versione !== VERSIONE) throw new Error(`versione della ricevuta non supportata: ${r?.versione}`);
  if (!/^[0-9a-f]{64}$/.test(r.salt ?? "")) throw new Error("sale della ricevuta non valido");
  if (!/^[0-9a-f]{64}$/.test(r.impronta ?? "")) throw new Error("impronta della ricevuta non valida");
  if (!/^[0-9a-f]{64}$/.test(r.entryHash ?? "")) throw new Error("entryHash della ricevuta non valido");
  if (!Number.isSafeInteger(r.id) || r.id < 0) throw new Error("numero di evento della ricevuta non valido");
  return { ...r, timestamp_ns: r.timestamp_ns === undefined ? undefined : BigInt(r.timestamp_ns) };
}

// Verifiche della demo: stessa logica di `scripts/verifica.mjs --evento N` (dal vivo, firma entro 5 minuti);
// solo il fascicolo JSON conservato usa la modalita' archivio. Web Crypto: funziona nel browser e in Node 22.
//
// Albero certificato del registro: ["eventi", be64(id)] -> entryHash, ["testa"], ["lunghezza"] -> be64(n).
import { Certificate, lookup_path, LookupPathStatus, lookupResultToBuffer, uint8Equals } from "@icp-sdk/core/agent";
import { PipeArrayBuffer, lebDecode } from "@icp-sdk/core/candid";
import { verifyCertification } from "@dfinity/certificate-verification";
import { hex, improntaNTC1, sha256, unhex } from "./impronta.js";

const utf8 = (s) => new TextEncoder().encode(s);
export const be64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; };

// Formula NT1: SHA-256( prevHash || utf8("NT1|" id "|" timestamp "|" tipo "|" rif "|" impronta) )
export const corpoNT1 = (e) => `NT1|${e.id}|${e.timestamp}|${e.tipo === "registrata" ? "R" : "V"}|${e.rif ?? "-"}|${e.impronta}`;
export const hashNT1 = (e, prev) => sha256(prev, utf8(corpoNT1(e)));

export class ErroreVerifica extends Error {}
const fail = (m) => { throw new ErroreVerifica(m); };

// Solo "Found" e' una prova; "Absent", "Unknown" o "Error" no.
function leggi(tree, path, cosa) {
  const r = lookup_path(path, tree);
  if (r.status === LookupPathStatus.Found) return Uint8Array.from(r.value);
  if (r.status === LookupPathStatus.Absent) fail(`${cosa}: assente dall'albero firmato dalla rete`);
  fail(`${cosa}: il witness non copre la chiave (${r.status})`);
}

// Prova di un evento: NT1 ricalcolato, firma della rete (BLS, root key), witness dell'evento.
// Dal vivo (default): la firma deve avere al massimo FRESCHEZZA_MS di scarto dall'ora del PC.
// Modalita' archivio (solo prove conservate): un certificato vecchio non viene rifiutato, se ne riporta la data.
export const FRESCHEZZA_MS = 5 * 60 * 1000;
export async function verificaProva(prova, { canisterId, rootKey, archivio = false }) {
  const e = prova.evento;
  const h = await hashNT1(e, e.prevHash);
  if (!uint8Equals(h, e.entryHash)) fail("l'hash NT1 ricalcolato non corrisponde all'evento");
  if (!prova.certificato) fail("nessuna firma della rete (la chiamata deve essere una query)");
  let tree;
  try {
    tree = await verifyCertification({
      canisterId, encodedCertificate: prova.certificato, encodedTree: prova.witness, rootKey,
      maxCertificateTimeOffsetMs: archivio ? Number.MAX_SAFE_INTEGER : FRESCHEZZA_MS,
    });
  } catch (err) {
    const msg = err?.message ?? String(err);
    if (/too far in the (past|future)/.test(msg)) {
      fail("firma della rete fuori dai 5 minuti dall'ora di questo computer (risposta non recente o orologio sbagliato): " + msg);
    }
    fail("firma della rete o witness non validi: " + msg);
  }
  if (!uint8Equals(leggi(tree, [utf8("eventi"), be64(e.id)], `evento ${e.id}`), h)) {
    fail("l'evento non corrisponde a quello firmato dalla rete");
  }
  const lunghezza = new DataView(leggi(tree, [utf8("lunghezza")], "lunghezza").buffer).getBigUint64(0);
  const cert = await Certificate.create({
    certificate: prova.certificato, rootKey, principal: { canisterId }, disableTimeVerification: true,
  });
  const ns = lebDecode(new PipeArrayBuffer(lookupResultToBuffer(cert.lookup_path(["time"]))));
  return { evento: e, entryHash: h, firmataIl: new Date(Number(ns / 1_000_000n)), lunghezza, archivio };
}

// Verifica di un documento rispetto alla sua ricevuta NTC1.
// esito: "superata" | "manomesso" | "estranea" | "assente" | "non_verificabile"
export async function verificaDocumento({ registro, rootKey, ricevuta, contenuto }) {
  const impronta = await improntaNTC1(unhex(ricevuta.salt), contenuto);
  const id = BigInt(ricevuta.id);
  const prova = await registro.provaEvento(id);
  if (!prova) return { esito: "assente", impronta, motivo: `l'evento ${id} non esiste in questo registro` };
  let p;
  try { p = await verificaProva(prova, { canisterId: registro.canisterId, rootKey }); }
  catch (err) {
    if (err instanceof ErroreVerifica) return { esito: "non_verificabile", impronta, motivo: err.message };
    throw err;
  }
  if (p.evento.tipo !== "registrata") {
    return { esito: "non_verificabile", impronta, prova: p, motivo: `l'evento ${id} e' una revoca, non una registrazione` };
  }
  const registrata = p.evento.impronta;
  // Prima la ricevuta contro l'evento: se non coincidono, la ricevuta e' di un altro registro (per esempio
  // ricreato con lo stesso ID dopo un riavvio della rete locale) e il file non c'entra.
  // "Manomesso" solo con ricevuta coerente con l'evento e file diverso.
  if (registrata !== ricevuta.impronta || hex(p.entryHash) !== ricevuta.entryHash) {
    return { esito: "estranea", impronta, registrata, prova: p };
  }
  if (registrata !== impronta) return { esito: "manomesso", impronta, registrata, prova: p };
  const stato = await registro.verificaImpronta(impronta);
  if (!stato || stato.id !== id) return { esito: "non_verificabile", impronta, prova: p, motivo: "il registro non associa l'impronta a questo evento" };
  return { esito: "superata", impronta, registrata, prova: p, stato: stato.stato };
}

// L'evento con il precedente e il successivo; controlla i collegamenti della catena.
export async function catenaAttorno(registro, id) {
  id = BigInt(id);
  const [precedente, evento, successivo] = await Promise.all([
    id > 0n ? registro.evento(id - 1n) : null, registro.evento(id), registro.evento(id + 1n),
  ]);
  if (!evento) throw new ErroreVerifica(`evento ${id} inesistente`);
  const integro = async (e) => e === null || uint8Equals(await hashNT1(e, e.prevHash), e.entryHash);
  return {
    precedente, evento, successivo,
    collegatoPrima: precedente ? uint8Equals(precedente.entryHash, evento.prevHash) : evento.prevHash.length === 0,
    collegatoDopo: successivo ? uint8Equals(evento.entryHash, successivo.prevHash) : null,
    integri: (await Promise.all([precedente, evento, successivo].map(integro))).every(Boolean),
  };
}

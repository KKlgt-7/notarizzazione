// Fascicolo per l'audit: clienti, aree e misure di esempio, evidenze registrate.
// Tutto resta nel browser (localStorage) e nei file esportati: nel registro va SOLO l'impronta,
// mai nomi o codici dei clienti, aree o nomi dei file.
import { Principal } from "@icp-sdk/core/principal";
import { hex, jsonConInteri, unhex } from "./impronta.js";
import { verificaProva } from "./verifica.js";

// Aree e misure di ESEMPIO, non codici ufficiali ACN.
export const AREE = [
  { codice: "governance", nome: "Governance", misure: [
    "Politica di sicurezza approvata dall'organo di amministrazione",
    "Ruoli e responsabilità per la sicurezza",
    "Verbale di riesame periodico della sicurezza",
  ] },
  { codice: "rischio", nome: "Gestione del rischio", misure: [
    "Inventario di asset e servizi",
    "Analisi dei rischi aggiornata",
    "Piano di trattamento dei rischi",
  ] },
  { codice: "formazione", nome: "Formazione", misure: [
    "Piano di formazione annuale",
    "Registro delle presenze ai corsi",
    "Formazione dell'organo di amministrazione",
  ] },
  { codice: "backup", nome: "Backup e continuità", misure: [
    "Procedura di backup",
    "Prova di ripristino documentata",
    "Piano di continuità operativa",
  ] },
  { codice: "incidenti", nome: "Gestione degli incidenti", misure: [
    "Procedura di gestione degli incidenti",
    "Procedura di notifica al CSIRT Italia",
    "Registro degli incidenti",
  ] },
  { codice: "fornitori", nome: "Fornitori rilevanti", misure: [
    "Elenco dei fornitori rilevanti",
    "Clausole di sicurezza nei contratti",
    "Valutazione periodica dei fornitori",
  ] },
];

export const TIPI_SOGGETTO = { essenziale: "Soggetto essenziale", importante: "Soggetto importante" };
export const nomeArea = (codice) => AREE.find((a) => a.codice === codice)?.nome ?? codice;

const CHIAVE = "cybervault-demo:fascicolo";
export const statoVuoto = () => ({ versione: 1, clienti: [], evidenze: [] });

export function carica(memoria) {
  try {
    const s = JSON.parse(memoria.getItem(CHIAVE) ?? "null");
    if (s?.versione === 1 && Array.isArray(s.clienti) && Array.isArray(s.evidenze)) return s;
  } catch { /* memoria non leggibile: si riparte vuoti */ }
  return statoVuoto();
}

export function salva(memoria, stato) {
  try { memoria.setItem(CHIAVE, JSON.stringify(stato)); return true; } catch { return false; }
}

// Codice pseudonimo progressivo (CL-0001, CL-0002, ...).
export function aggiungiCliente(stato, { nome, tipo }) {
  if (!TIPI_SOGGETTO[tipo]) throw new Error("tipo di soggetto non valido");
  const n = stato.clienti.reduce((m, c) => Math.max(m, Number(c.codice.slice(3))), 0) + 1;
  const cliente = { codice: `CL-${String(n).padStart(4, "0")}`, nome: nome.trim(), tipo };
  stato.clienti.push(cliente);
  return cliente;
}

// La ricevuta e' salvata in JSON (timestamp_ns come stringa di cifre).
export function aggiungiEvidenza(stato, { cliente, area, misura, ricevuta }) {
  const evidenza = {
    cliente, area, misura, documento: ricevuta.documento,
    ricevuta: { ...ricevuta, timestamp_ns: String(ricevuta.timestamp_ns) },
  };
  stato.evidenze.push(evidenza);
  return evidenza;
}

export const evidenzeDi = (stato, cliente) => stato.evidenze.filter((e) => e.cliente === cliente);

// Per ogni area: misure con evidenza e misure che mancano (gap da colmare).
export function riepilogo(stato, cliente) {
  const ev = evidenzeDi(stato, cliente);
  return AREE.map((a) => {
    const misure = a.misure.map((m) => ({ misura: m, evidenze: ev.filter((e) => e.area === a.codice && e.misura === m) }));
    return { ...a, misure, mancanti: misure.filter((m) => m.evidenze.length === 0).length };
  });
}

export const dataUTC = (ns) => new Date(Number(BigInt(ns) / 1_000_000n)).toISOString();

// CSV per l'audit: SENZA sale. Ogni riga si verifica con
//   node scripts/verifica.mjs --canister <canister> --evento <evento>
const COLONNE = ["cliente", "tipo_soggetto", "area", "misura", "documento", "evento", "data_utc", "impronta", "entry_hash", "canister", "formato"];
function campo(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // niente formule quando si apre in un foglio di calcolo
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function esportaCSV(stato, cliente) {
  const c = stato.clienti.find((x) => x.codice === cliente);
  const righe = evidenzeDi(stato, cliente).map((e) => [
    cliente, c?.tipo, nomeArea(e.area), e.misura, e.documento, e.ricevuta.id,
    dataUTC(e.ricevuta.timestamp_ns), e.ricevuta.impronta, e.ricevuta.entryHash, e.ricevuta.canister, e.ricevuta.versione,
  ]);
  return [COLONNE, ...righe].map((r) => r.map(campo).join(",")).join("\r\n") + "\r\n";
}

// JSON completo: ricevute NTC1 (CON il sale) e prova di ogni evento (firma della rete + witness).
// Si riverifica offline con verificaFascicolo. Il nome del cliente non viene esportato.
export const FORMATO_JSON = "cybervault-fascicolo-demo-1";
export function esportaJSON(stato, cliente, { canister, rootKey, prove }) {
  const c = stato.clienti.find((x) => x.codice === cliente);
  const file = {
    formato: FORMATO_JSON,
    avviso: "Contiene i sali segreti delle evidenze: conservalo con i documenti e non condividerlo. Per l'audit usa il CSV.",
    rete: "locale",
    canister,
    rootKeyLocale: hex(rootKey),
    esportatoIl: new Date().toISOString(),
    cliente: { codice: cliente, tipo: c?.tipo },
    evidenze: evidenzeDi(stato, cliente).map((e) => {
      const p = prove.get(e.ricevuta.id);
      return {
        area: e.area, misura: e.misura, documento: e.documento,
        ricevuta: { ...e.ricevuta, timestamp_ns: BigInt(e.ricevuta.timestamp_ns) },
        prova: p && {
          evento: {
            id: p.evento.id, timestamp: p.evento.timestamp, tipo: p.evento.tipo, rif: p.evento.rif,
            impronta: p.evento.impronta, prevHash: hex(p.evento.prevHash), entryHash: hex(p.evento.entryHash),
          },
          certificato: p.certificato && hex(p.certificato),
          witness: hex(p.witness),
        },
      };
    }),
  };
  return jsonConInteri(file);
}

// Verifica offline di un fascicolo JSON. Rete locale: la root key viene dal file (vale solo per
// prove); sulla rete pubblica andra' usata la chiave radice integrata nella libreria.
export async function verificaFascicolo(testo) {
  const f = JSON.parse(testo.replace(/("(?:timestamp_ns|timestamp|id|rif)"\s*:\s*)(-?\d+)/g, '$1"$2"'));
  if (f.formato !== FORMATO_JSON) throw new Error("formato del fascicolo sconosciuto");
  const canisterId = Principal.fromText(f.canister);
  const rootKey = unhex(f.rootKeyLocale);
  const esiti = [];
  for (const e of f.evidenze) {
    if (!e.prova) throw new Error(`manca la prova dell'evento ${e.ricevuta.id}`);
    const ev = e.prova.evento;
    const prova = {
      evento: {
        id: BigInt(ev.id), timestamp: BigInt(ev.timestamp), tipo: ev.tipo, rif: ev.rif === null ? null : BigInt(ev.rif),
        impronta: ev.impronta, prevHash: unhex(ev.prevHash), entryHash: unhex(ev.entryHash),
      },
      certificato: e.prova.certificato ? unhex(e.prova.certificato) : null,
      witness: unhex(e.prova.witness),
    };
    const p = await verificaProva(prova, { canisterId, rootKey });
    if (String(p.evento.id) !== String(e.ricevuta.id) || p.evento.impronta !== e.ricevuta.impronta || hex(p.entryHash) !== e.ricevuta.entryHash) {
      throw new Error(`la ricevuta dell'evento ${e.ricevuta.id} non corrisponde alla prova`);
    }
    esiti.push({ id: p.evento.id, firmataIl: p.firmataIl });
  }
  return esiti;
}

// Fascicolo per l'audit: clienti, aree e misure di esempio, evidenze registrate.
// Tutto resta nel browser (localStorage) e nei file esportati: nel registro va SOLO l'impronta,
// mai nomi o codici dei clienti, aree, nomi dei file o il responsabile (dato personale).
import { Principal } from "@icp-sdk/core/principal";
import { hex, improntaNTC1, jsonConInteri, nuovoSale, ricevutaNTC1, unhex } from "./impronta.js";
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

// Tipo di documento (riferimento: FAQ ACN ODA.8-ODA.12). Per gli strategici si annota la data di
// approvazione: resta nel browser e nella ricevuta, mai nel registro.
export const TIPI_DOCUMENTO = {
  strategico: "Documento strategico (approvato dall'organo di amministrazione)",
  tecnico: "Documento tecnico od operativo",
};
export const nomeTipoDocumento = (t) => TIPI_DOCUMENTO[t] ?? "Non indicato";

// Date AAAA-MM-GG: le stringhe si confrontano come date.
const dueCifre = (n) => String(n).padStart(2, "0");
export const giornoLocale = (oggi = new Date()) => `${oggi.getFullYear()}-${dueCifre(oggi.getMonth() + 1)}-${dueCifre(oggi.getDate())}`;
function dataValida(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [a, m, g] = s.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1, g));
  return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === g;
}
function piuGiorni(s, n) {
  const [a, m, g] = s.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, g + n)).toISOString().slice(0, 10);
}

// Data AAAA-MM-GG valida e non nel futuro (confronto con la data locale di oggi).
export function dataApprovazioneValida(s, oggi = new Date()) {
  return dataValida(s) && s <= giornoLocale(oggi);
}

// Responsabile e prossimo riesame: restano nel browser, nella ricevuta e negli export, mai nel registro.
export const MAX_RESPONSABILE = 80;
// Stesso giorno tra dodici mesi; il 29 febbraio diventa 28 febbraio.
export function traDodiciMesi(oggi = new Date()) {
  const a = oggi.getFullYear() + 1;
  const m = oggi.getMonth();
  const g = Math.min(oggi.getDate(), new Date(Date.UTC(a, m + 1, 0)).getUTCDate());
  return `${a}-${dueCifre(m + 1)}-${dueCifre(g)}`;
}
export function controllaRiesame(responsabile, prossimoRiesame, oggi = new Date()) {
  const r = String(responsabile ?? "").trim();
  if (r.length > MAX_RESPONSABILE) throw new Error(`il nome del responsabile supera ${MAX_RESPONSABILE} caratteri`);
  if (!dataValida(prossimoRiesame) || prossimoRiesame < giornoLocale(oggi)) {
    throw new Error("indica una data valida per il prossimo riesame, non nel passato");
  }
  return { responsabile: r || undefined, prossimoRiesame };
}
// "scaduto" (prima di oggi), "entro30" (da oggi a oggi + 30 giorni), "ok", null senza data (evidenze vecchie).
export function statoRiesame(prossimoRiesame, oggi = new Date()) {
  if (!dataValida(prossimoRiesame)) return null;
  const g = giornoLocale(oggi);
  if (prossimoRiesame < g) return "scaduto";
  return prossimoRiesame <= piuGiorni(g, 30) ? "entro30" : "ok";
}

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

// Azzera solo il fascicolo di questo browser: l'accesso con Internet Identity e il tema restano.
export function azzera(memoria) {
  try { memoria.removeItem(CHIAVE); return true; } catch { return false; }
}

// Codice pseudonimo progressivo (CL-0001, CL-0002, ...).
export function aggiungiCliente(stato, { nome, tipo }) {
  if (!TIPI_SOGGETTO[tipo]) throw new Error("tipo di soggetto non valido");
  const n = stato.clienti.reduce((m, c) => Math.max(m, Number(c.codice.slice(3))), 0) + 1;
  const cliente = { codice: `CL-${String(n).padStart(4, "0")}`, nome: nome.trim(), tipo };
  stato.clienti.push(cliente);
  return cliente;
}

// Controlla tipo e data prima della registrazione (anche aggiungiEvidenza la ripete).
export function controllaTipo(tipoDocumento, approvatoIl) {
  if (!TIPI_DOCUMENTO[tipoDocumento]) throw new Error("scegli il tipo di documento");
  if (tipoDocumento === "strategico" && !dataApprovazioneValida(approvatoIl)) {
    throw new Error("indica una data di approvazione valida, non nel futuro");
  }
  return { tipoDocumento, approvatoIl: tipoDocumento === "strategico" ? approvatoIl : undefined };
}

// La ricevuta e' salvata in JSON (timestamp_ns come stringa di cifre).
export function aggiungiEvidenza(stato, { cliente, area, misura, ricevuta, tipoDocumento, approvatoIl, responsabile, prossimoRiesame, oggi }) {
  const t = controllaTipo(tipoDocumento, approvatoIl);
  const r = controllaRiesame(responsabile, prossimoRiesame, oggi);
  const evidenza = {
    cliente, area, misura, documento: ricevuta.documento, tipoDocumento: t.tipoDocumento,
    ...(t.approvatoIl ? { approvatoIl: t.approvatoIl } : {}),
    ...(r.responsabile ? { responsabile: r.responsabile } : {}),
    prossimoRiesame: r.prossimoRiesame,
    ricevuta: { ...ricevuta, timestamp_ns: String(ricevuta.timestamp_ns) },
  };
  stato.evidenze.push(evidenza);
  return evidenza;
}

// Registrazione completa di un'evidenza. Al registro va SOLO l'impronta: mai nome del file,
// cliente, tipo, date o responsabile. Tutti i controlli avvengono prima della registrazione.
export async function registraEvidenza(stato, {
  registro, canister, cliente, area, misura, documento, contenuto, sale = nuovoSale(),
  tipoDocumento, approvatoIl, responsabile, prossimoRiesame, oggi,
}) {
  const t = controllaTipo(tipoDocumento, approvatoIl);
  const r = controllaRiesame(responsabile, prossimoRiesame, oggi);
  const impronta = await improntaNTC1(sale, contenuto);
  const registrazione = await registro.registra(impronta);
  const versione = prossimaVersione(stato, { cliente, area, misura, documento });
  const ricevuta = ricevutaNTC1({ documento, sale, impronta, registrazione, canister, ...t, versioneDocumento: versione, ...r });
  const evidenza = aggiungiEvidenza(stato, { cliente, area, misura, ricevuta, ...t, ...r, oggi });
  return { evidenza, ricevuta, registrazione, versione };
}

export const evidenzeDi = (stato, cliente) => stato.evidenze.filter((e) => e.cliente === cliente);

// Versioni: stesso cliente, stessa misura e stesso nome di file (maiuscole indifferenti),
// numerate v1, v2, ... in ordine di registrazione.
const chiaveDocumento = (e) => JSON.stringify([e.cliente, e.area, e.misura, e.documento.toLocaleLowerCase("it")]);
export function versioni(stato) {
  const conta = new Map();
  const v = new Map();
  for (const e of stato.evidenze) {
    const k = chiaveDocumento(e);
    conta.set(k, (conta.get(k) ?? 0) + 1);
    v.set(e, conta.get(k));
  }
  return v;
}
export function prossimaVersione(stato, { cliente, area, misura, documento }) {
  const k = chiaveDocumento({ cliente, area, misura, documento });
  return stato.evidenze.filter((e) => chiaveDocumento(e) === k).length + 1;
}
// Evidenze di una misura raggruppate per documento: [{ documento, versioni: [evidenza, ...] }].
export function documentiDi(evidenze) {
  const g = new Map();
  for (const e of evidenze) {
    const k = chiaveDocumento(e);
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(e);
  }
  return [...g.values()].map((v) => ({ documento: v.at(-1).documento, versioni: v }));
}

// Per ogni area: misure con evidenza e misure che mancano (gap da colmare), e riesami scaduti o
// entro 30 giorni. Il riesame conta solo per l'ultima versione di ogni documento; per la misura
// vale il piu' urgente dei suoi documenti (null se nessuno ha la data).
const URGENZA = { ok: 0, entro30: 1, scaduto: 2 };
export function riepilogo(stato, cliente, oggi = new Date()) {
  const ev = evidenzeDi(stato, cliente);
  return AREE.map((a) => {
    const misure = a.misure.map((m) => {
      const evidenze = ev.filter((e) => e.area === a.codice && e.misura === m);
      const riesami = documentiDi(evidenze).map(({ versioni }) => statoRiesame(versioni.at(-1).prossimoRiesame, oggi)).filter(Boolean);
      const riesame = riesami.reduce((p, s) => (p && URGENZA[p] >= URGENZA[s] ? p : s), null);
      return { misura: m, evidenze, riesami, riesame };
    });
    const conta = (s) => misure.reduce((n, m) => n + m.riesami.filter((x) => x === s).length, 0);
    return { ...a, misure, mancanti: misure.filter((m) => m.evidenze.length === 0).length, scaduti: conta("scaduto"), entro30: conta("entro30") };
  });
}

export const dataUTC = (ns) => new Date(Number(BigInt(ns) / 1_000_000n)).toISOString();

// CSV per l'audit: SENZA sale. Ogni riga si verifica con
//   node scripts/verifica.mjs --canister <canister> --evento <evento>
// Le colonne aggiunte stanno in coda: le precedenti restano al loro posto.
const COLONNE = ["cliente", "tipo_soggetto", "area", "misura", "documento", "evento", "data_utc", "impronta", "entry_hash", "canister", "formato",
  "tipo_documento", "approvato_il", "versione_documento", "responsabile", "prossimo_riesame"];
function campo(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // niente formule quando si apre in un foglio di calcolo
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function esportaCSV(stato, cliente) {
  const c = stato.clienti.find((x) => x.codice === cliente);
  const v = versioni(stato);
  const righe = evidenzeDi(stato, cliente).map((e) => [
    cliente, c?.tipo, nomeArea(e.area), e.misura, e.documento, e.ricevuta.id,
    dataUTC(e.ricevuta.timestamp_ns), e.ricevuta.impronta, e.ricevuta.entryHash, e.ricevuta.canister, e.ricevuta.versione,
    e.tipoDocumento, e.approvatoIl, `v${v.get(e)}`, e.responsabile, e.prossimoRiesame,
  ]);
  return [COLONNE, ...righe].map((r) => r.map(campo).join(",")).join("\r\n") + "\r\n";
}

// JSON completo: ricevute NTC1 (CON il sale) e prova di ogni evento (firma della rete + witness).
// Si riverifica offline con verificaFascicolo. Il nome del cliente non viene esportato.
export const FORMATO_JSON = "cybervault-fascicolo-demo-1";
// Rete locale: la root key sta nel fascicolo stesso, quindi la verifica offline non e' indipendente.
export const AVVISO_ROOT_KEY_LOCALE = "Rete locale: la chiave della rete usata per la verifica viene dal file stesso, " +
  "quindi questa verifica NON è una prova indipendente (controlla solo la coerenza interna del fascicolo).";
export function esportaJSON(stato, cliente, { canister, rootKey, prove }) {
  const c = stato.clienti.find((x) => x.codice === cliente);
  const v = versioni(stato);
  const file = {
    formato: FORMATO_JSON,
    avviso: "Contiene i sali segreti delle evidenze: conservalo con i documenti e non condividerlo. Per l'audit usa il CSV.",
    rete: "locale",
    canister,
    rootKeyLocale: hex(rootKey),
    avvisoVerifica: AVVISO_ROOT_KEY_LOCALE,
    esportatoIl: new Date().toISOString(),
    cliente: { codice: cliente, tipo: c?.tipo },
    evidenze: evidenzeDi(stato, cliente).map((e) => {
      const p = prove.get(e.ricevuta.id);
      return {
        area: e.area, misura: e.misura, documento: e.documento,
        tipoDocumento: e.tipoDocumento ?? null, approvatoIl: e.approvatoIl ?? null, versioneDocumento: v.get(e),
        responsabile: e.responsabile ?? null, prossimoRiesame: e.prossimoRiesame ?? null,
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

// Verifica offline di un fascicolo JSON, in modalita' archivio (le prove conservate invecchiano).
// Rete locale: la root key viene dal file, quindi non e' una prova indipendente (AVVISO_ROOT_KEY_LOCALE);
// sulla rete pubblica andra' usata la chiave radice integrata nella libreria.
// Restituisce { esiti, avviso }.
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
    const p = await verificaProva(prova, { canisterId, rootKey, archivio: true });
    if (String(p.evento.id) !== String(e.ricevuta.id) || p.evento.impronta !== e.ricevuta.impronta || hex(p.entryHash) !== e.ricevuta.entryHash) {
      throw new Error(`la ricevuta dell'evento ${e.ricevuta.id} non corrisponde alla prova`);
    }
    esiti.push({ id: p.evento.id, firmataIl: p.firmataIl });
  }
  return { esiti, avviso: AVVISO_ROOT_KEY_LOCALE };
}

#!/usr/bin/env node
// Test della demo web senza browser, con gli stessi moduli di demo/src. SOLO RETE LOCALE.
//
//   node scripts/test_demo.mjs prepara       nuova identita' di test (chiave in /tmp/cybervault-demo, fuori dal repo);
//                                            stampa il Principal, da autorizzare sul registro demo con --identity demo-locale
//   node scripts/test_demo.mjs [--offline]   controlli; con --offline solo quelli che non usano la rete
//   opzioni: --registro <id>  (predefinito: demo/.locale/registro.txt)
//
// Non usa identita' di icp-cli: registra con la chiave di test, legge come il browser.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CanisterStatus } from "@icp-sdk/core/agent";
import { Ed25519KeyIdentity } from "@icp-sdk/core/identity";
import { Principal } from "@icp-sdk/core/principal";
import * as F from "../demo/src/fascicolo.js";
import { hex, improntaNTC1, jsonConInteri, leggiRicevuta, nuovoSale, ricevutaNTC1 } from "../demo/src/impronta.js";
import { creaRegistro } from "../demo/src/rete.js";
import { rootKeyLocale } from "./rete-locale.mjs";
import { catenaAttorno, ErroreVerifica, FRESCHEZZA_MS, hashNT1, verificaDocumento, verificaProva } from "../demo/src/verifica.js";

const RADICE = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOST = process.env.ICP_HOST ?? "http://127.0.0.1:8000";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(HOST)) {
  console.error("RIFIUTATO: i test della demo si fanno solo sulla rete locale"); process.exit(1);
}
const DIR = "/tmp/cybervault-demo";
const CHIAVE = join(DIR, "identita-test.json");
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

if (args[0] === "prepara") {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const seme = randomBytes(32);
  writeFileSync(CHIAVE, JSON.stringify({ seme: seme.toString("hex") }), { mode: 0o600 });
  console.log(Ed25519KeyIdentity.generate(Uint8Array.from(seme)).getPrincipal().toText());
  process.exit(0);
}

const OFFLINE = args.includes("--offline");
let riuscite = 0; let fallite = 0;
const assert = (c, m) => { if (!c) throw new Error(m); };
async function controllo(nome, f) {
  try { await f(); console.log(`OK    ${nome}`); riuscite++; }
  catch (e) { console.log(`FAIL  ${nome}: ${e?.message ?? e}`); fallite++; }
}
const RUN = join(DIR, `run-${Date.now()}`);
mkdirSync(RUN, { recursive: true, mode: 0o700 });

// ---------- controlli senza rete ----------

const PY_IMPRONTA = [
  "import importlib.util, sys",
  "s = importlib.util.spec_from_file_location('notarizza', sys.argv[1]); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)",
  "print(m.impronta(sys.argv[2], bytes.fromhex(sys.argv[3])))",
].join("\n");
await controllo("impronta NTC1 uguale a notarizza.py", async () => {
  // 0 byte, 1 byte, e piu' di un blocco da 1 MiB di notarizza.py
  for (const n of [0, 1, 2_500_000]) {
    const file = join(RUN, `ntc1-${n}.bin`);
    const contenuto = randomBytes(n);
    writeFileSync(file, contenuto);
    const sale = nuovoSale();
    const js = await improntaNTC1(sale, Uint8Array.from(contenuto));
    const py = execFileSync("python3", ["-I", "-c", PY_IMPRONTA, join(RADICE, "scripts", "notarizza.py"), file, hex(sale)], { encoding: "utf8" }).trim();
    assert(js === py, `${n} byte: demo ${js}, notarizza.py ${py}`);
  }
});

// Copia della formula di scripts/verifica.mjs (eventi in forma Candid), scritta con node:crypto.
function nt1Riferimento(e, prev) {
  const tipo = "registrata" in e.tipo ? "R" : "V";
  const rif = e.rif.length ? e.rif[0].toString() : "-";
  return createHash("sha256").update(prev).update(`NT1|${e.id}|${e.timestamp}|${tipo}|${rif}|${e.impronta}`, "utf8").digest("hex");
}
await controllo("formula NT1 uguale al verificatore", async () => {
  const casi = [
    { id: 0n, timestamp: 1761400000000000000n, tipo: { registrata: null }, rif: [], prev: new Uint8Array(0) },
    { id: 41n, timestamp: 1761400000123456789n, tipo: { registrata: null }, rif: [], prev: randomBytes(32) },
    { id: 12345n, timestamp: 1761499999999999999n, tipo: { revocata: null }, rif: [7n], prev: randomBytes(32) },
  ];
  for (const c of casi) {
    const impronta = randomBytes(32).toString("hex");
    const demo = { id: c.id, timestamp: c.timestamp, tipo: "registrata" in c.tipo ? "registrata" : "revocata", rif: c.rif[0] ?? null, impronta };
    const a = hex(await hashNT1(demo, Uint8Array.from(c.prev)));
    const b = nt1Riferimento({ ...c, impronta }, c.prev);
    assert(a === b, `evento ${c.id}: demo ${a}, verificatore ${b}`);
  }
});

// Prossimo riesame predefinito (obbligatorio per ogni nuova evidenza).
const RIESAME = { prossimoRiesame: F.traDodiciMesi() };

await controllo("CSV del fascicolo senza sali", async () => {
  const stato = F.statoVuoto();
  const c = F.aggiungiCliente(stato, { nome: "Cliente di prova", tipo: "essenziale" });
  const sali = [];
  for (const [i, documento] of ["politica.pdf", "=HYPERLINK(\"x\")", "verbale, firmato.pdf"].entries()) {
    const sale = nuovoSale(); sali.push(hex(sale));
    const ricevuta = ricevutaNTC1({
      documento, sale, impronta: randomBytes(32).toString("hex"),
      registrazione: { id: BigInt(i), timestamp: 1761400000000000000n + BigInt(i), entryHash: randomBytes(32) }, canister: "aaaaa-aa",
    });
    const tipo = i === 0 ? { tipoDocumento: "strategico", approvatoIl: "2026-03-15" } : { tipoDocumento: "tecnico" };
    F.aggiungiEvidenza(stato, { cliente: c.codice, area: "governance", misura: F.AREE[0].misure[i], ricevuta, ...tipo, ...RIESAME });
  }
  const csv = F.esportaCSV(stato, c.codice);
  for (const s of sali) assert(!csv.includes(s), "il CSV contiene un sale");
  assert(!csv.includes("Cliente di prova"), "il CSV contiene il nome del cliente");
  const righe = csv.trimEnd().split("\r\n");
  assert(righe.length === 4, `attese 4 righe, trovate ${righe.length}`);
  assert(righe[0] === "cliente,tipo_soggetto,area,misura,documento,evento,data_utc,impronta,entry_hash,canister,formato,tipo_documento,approvato_il,versione_documento,responsabile,prossimo_riesame",
    `intestazione inattesa: ${righe[0]}`);
  assert(righe[1].endsWith(`,NTC1,strategico,2026-03-15,v1,,${RIESAME.prossimoRiesame}`), `tipo/data/versione mancanti: ${righe[1]}`);
  assert(righe[2].endsWith(`,NTC1,tecnico,,v1,,${RIESAME.prossimoRiesame}`), `tipo tecnico inatteso: ${righe[2]}`);
  assert(righe[2].includes(`"'=HYPERLINK(""x"")"`), "formula non neutralizzata");
  assert(righe[3].includes('"verbale, firmato.pdf"'), "virgola non protetta");
});

// Ricevuta finta per i controlli offline.
const ricevutaFinta = (documento, i = 0) => ricevutaNTC1({
  documento, sale: nuovoSale(), impronta: randomBytes(32).toString("hex"),
  registrazione: { id: BigInt(i), timestamp: 1761400000000000000n + BigInt(i), entryHash: randomBytes(32) }, canister: "aaaaa-aa",
});

await controllo("JSON del fascicolo: avviso sulla root key presa dal file", async () => {
  const st = F.statoVuoto();
  const c = F.aggiungiCliente(st, { nome: "Cliente di prova", tipo: "importante" });
  F.aggiungiEvidenza(st, { cliente: c.codice, area: "backup", misura: F.AREE[3].misure[0], ricevuta: ricevutaFinta("piano.pdf"), tipoDocumento: "tecnico", ...RIESAME });
  const f = JSON.parse(F.esportaJSON(st, c.codice, { canister: "aaaaa-aa", rootKey: randomBytes(32), prove: new Map() }));
  assert(f.avvisoVerifica === F.AVVISO_ROOT_KEY_LOCALE, "manca avvisoVerifica nel JSON esportato");
  assert(/NON è una prova indipendente/.test(F.AVVISO_ROOT_KEY_LOCALE), "testo dell'avviso inatteso");
});

await controllo("versioni dello stesso documento (v1, v2, v3)", async () => {
  const st = F.statoVuoto();
  const a = F.aggiungiCliente(st, { nome: "A", tipo: "importante" }).codice;
  const b = F.aggiungiCliente(st, { nome: "B", tipo: "importante" }).codice;
  const [m0, m1] = F.AREE[1].misure;
  const ev = (cliente, misura, documento, i) => F.aggiungiEvidenza(st, { cliente, area: "rischio", misura, ricevuta: ricevutaFinta(documento, i), tipoDocumento: "tecnico", ...RIESAME });
  assert(F.prossimaVersione(st, { cliente: a, area: "rischio", misura: m0, documento: "analisi.pdf" }) === 1, "prima versione non v1");
  const e1 = ev(a, m0, "analisi.pdf", 1);
  const altraMisura = ev(a, m1, "analisi.pdf", 2);
  const e2 = ev(a, m0, "Analisi.PDF", 3);
  const altroCliente = ev(b, m0, "analisi.pdf", 4);
  const altroNome = ev(a, m0, "inventario.xlsx", 5);
  assert(F.prossimaVersione(st, { cliente: a, area: "rischio", misura: m0, documento: "ANALISI.pdf" }) === 3, "prossima versione non v3");
  const e3 = ev(a, m0, "analisi.pdf", 6);
  const v = F.versioni(st);
  const visto = [e1, e2, e3, altraMisura, altroCliente, altroNome].map((e) => v.get(e)).join(",");
  assert(visto === "1,2,3,1,1,1", `versioni ${visto}, attese 1,2,3,1,1,1`);
  const gruppi = F.documentiDi(F.evidenzeDi(st, a).filter((e) => e.misura === m0));
  assert(gruppi.length === 2 && gruppi[0].versioni.length === 3 && gruppi[0].versioni.at(-1) === e3, "raggruppamento per documento errato");
  assert(F.esportaCSV(st, a).includes(`,tecnico,,v3,,${RIESAME.prossimoRiesame}\r\n`), "versione v3 assente dal CSV");
});

await controllo("tipo di documento e data di approvazione", async () => {
  const st = F.statoVuoto();
  const c = F.aggiungiCliente(st, { nome: "C", tipo: "essenziale" }).codice;
  const prova = (tipo) => F.aggiungiEvidenza(st, { cliente: c, area: "governance", misura: F.AREE[0].misure[0], ricevuta: ricevutaFinta("politica.pdf"), ...tipo, ...RIESAME });
  const domani = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  for (const [tipo, caso] of [
    [{}, "senza tipo"], [{ tipoDocumento: "altro" }, "tipo sconosciuto"],
    [{ tipoDocumento: "strategico" }, "strategico senza data"],
    [{ tipoDocumento: "strategico", approvatoIl: "15/03/2026" }, "data in altro formato"],
    [{ tipoDocumento: "strategico", approvatoIl: "2026-02-30" }, "data inesistente"],
    [{ tipoDocumento: "strategico", approvatoIl: domani }, "data nel futuro"],
  ]) {
    let rifiutato = false;
    try { prova(tipo); } catch { rifiutato = true; }
    assert(rifiutato, `accettato: ${caso}`);
  }
  assert(st.evidenze.length === 0, "evidenze aggiunte nonostante l'errore");
  const s = prova({ tipoDocumento: "strategico", approvatoIl: "2026-03-15" });
  assert(s.tipoDocumento === "strategico" && s.approvatoIl === "2026-03-15", "strategico non salvato");
  const t = prova({ tipoDocumento: "tecnico", approvatoIl: "2026-03-15" });
  assert(t.tipoDocumento === "tecnico" && !("approvatoIl" in t), "il tecnico conserva una data");
  assert(F.nomeTipoDocumento(undefined) === "Non indicato", "evidenze vecchie senza tipo");
});

await controllo("ricevuta: invariata senza campi nuovi, campi facoltativi in coda", async () => {
  const base = { documento: "x.pdf", sale: new Uint8Array(32), impronta: "ab".repeat(32), registrazione: { id: 7n, timestamp: 1761400000000000001n, entryHash: new Uint8Array(32) }, canister: "aaaaa-aa" };
  const attesa = `{\n  "versione": "NTC1",\n  "documento": "x.pdf",\n  "salt": "${"00".repeat(32)}",\n  "impronta": "${"ab".repeat(32)}",\n  "id": 7,\n  "timestamp_ns": 1761400000000000001,\n  "entryHash": "${"00".repeat(32)}",\n  "canister": "aaaaa-aa"\n}`;
  assert(jsonConInteri(ricevutaNTC1(base)) === attesa, "ricevuta senza campi nuovi diversa da quella di prima");
  const r = ricevutaNTC1({ ...base, tipoDocumento: "strategico", approvatoIl: "2026-03-15", versioneDocumento: 2 });
  assert(r.versione === "NTC1" && r.tipo_documento === "strategico" && r.approvato_il === "2026-03-15" && r.versione_documento === 2, "campi facoltativi assenti");
  const letta = leggiRicevuta(jsonConInteri(r));
  assert(letta.timestamp_ns === 1761400000000000001n && letta.versione_documento === 2, "ricevuta con campi nuovi non riletta");
  assert(!("responsabile" in r) && !("prossimo_riesame" in r), "campi del riesame presenti senza essere indicati");
  const n = ricevutaNTC1({ ...base, tipoDocumento: "tecnico", versioneDocumento: 1, responsabile: "Niccolò D'Amico", prossimoRiesame: "2027-11-02" });
  assert(Object.keys(n).slice(-3).join() === "versione_documento,responsabile,prossimo_riesame", `ordine dei campi: ${Object.keys(n).join()}`);
  const ln = leggiRicevuta(jsonConInteri(n));
  assert(ln.responsabile === "Niccolò D'Amico" && ln.prossimo_riesame === "2027-11-02", "responsabile o riesame non riletti");
});

const PY_VERIFICA_SENZA_RETE = [
  "import importlib.util, sys",
  "s = importlib.util.spec_from_file_location('notarizza', sys.argv[1]); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)",
  "class Rete(Exception): pass",
  "def finto(*a): raise Rete(a)",
  "m.icp = finto",
  "try: m.verifica(sys.argv[2], sys.argv[3])",
  "except Rete as e: print('RETE', *e.args[0][:2])",
].join("\n");
await controllo("notarizza.py accetta la ricevuta con responsabile e riesame (fino alla chiamata al registro)", async () => {
  const file = join(RUN, "riesame.txt");
  const contenuto = new TextEncoder().encode("Documento con responsabile\n");
  writeFileSync(file, contenuto);
  const sale = nuovoSale();
  const impronta = await improntaNTC1(sale, contenuto);
  const ricevuta = ricevutaNTC1({
    documento: "riesame.txt", sale, impronta, registrazione: { id: 3n, timestamp: 1761400000000000003n, entryHash: randomBytes(32) },
    canister: "aaaaa-aa", tipoDocumento: "strategico", approvatoIl: "2026-03-15", versioneDocumento: 1,
    responsabile: "Niccolò D'Amico", prossimoRiesame: "2027-11-02",
  });
  writeFileSync(`${file}.ricevuta.json`, jsonConInteri(ricevuta), { mode: 0o600 });
  const r = spawnSync("python3", ["-I", "-c", PY_VERIFICA_SENZA_RETE, join(RADICE, "scripts", "notarizza.py"), file, `${file}.ricevuta.json`], { encoding: "utf8" });
  assert(r.status === 0 && r.stdout.trim() === `RETE verifica_impronta ("${impronta}")`, (r.stdout + r.stderr).trim().split("\n").slice(-2).join(" | "));
});

await controllo("responsabile e prossimo riesame: validazione e data predefinita", async () => {
  const st = F.statoVuoto();
  const c = F.aggiungiCliente(st, { nome: "R", tipo: "importante" }).codice;
  const prova = (campi) => F.aggiungiEvidenza(st, { cliente: c, area: "governance", misura: F.AREE[0].misure[0], ricevuta: ricevutaFinta("politica.pdf"), tipoDocumento: "tecnico", ...campi });
  const ieri = new Date(); ieri.setDate(ieri.getDate() - 1);
  for (const [campi, caso] of [
    [{}, "senza data di riesame"], [{ prossimoRiesame: "02/11/2027" }, "data in altro formato"],
    [{ prossimoRiesame: "2027-02-30" }, "data inesistente"], [{ prossimoRiesame: F.giornoLocale(ieri) }, "data nel passato"],
    [{ ...RIESAME, responsabile: "x".repeat(81) }, "responsabile oltre 80 caratteri"],
  ]) {
    let rifiutato = false;
    try { prova(campi); } catch { rifiutato = true; }
    assert(rifiutato, `accettato: ${caso}`);
  }
  assert(st.evidenze.length === 0, "evidenze aggiunte nonostante l'errore");
  const oggi = prova({ prossimoRiesame: F.giornoLocale() });
  assert(oggi.prossimoRiesame === F.giornoLocale() && !("responsabile" in oggi), "riesame oggi senza responsabile non salvato");
  assert(!("responsabile" in prova({ ...RIESAME, responsabile: "   " })), "responsabile di soli spazi salvato");
  assert(prova({ ...RIESAME, responsabile: "  Niccolò D'Amico  " }).responsabile === "Niccolò D'Amico", "responsabile non ripulito dagli spazi");
  assert(prova({ ...RIESAME, responsabile: "x".repeat(80) }).responsabile.length === 80, "80 caratteri rifiutati");
  for (const [d, atteso] of [[new Date(2028, 1, 29), "2029-02-28"], [new Date(2026, 10, 2), "2027-11-02"], [new Date(2026, 11, 31), "2027-12-31"]]) {
    assert(F.traDodiciMesi(d) === atteso, `traDodiciMesi(${F.giornoLocale(d)}) = ${F.traDodiciMesi(d)}, atteso ${atteso}`);
  }
});

await controllo("riesame scaduto ed entro 30 giorni: stato e conteggi", async () => {
  const OGGI = new Date(2026, 10, 2, 12); // 2 novembre 2026, ora locale
  for (const [d, atteso] of [["2026-11-01", "scaduto"], ["2026-11-02", "entro30"], ["2026-12-02", "entro30"], ["2026-12-03", "ok"], [undefined, null]]) {
    assert(F.statoRiesame(d, OGGI) === atteso, `statoRiesame(${d}) = ${F.statoRiesame(d, OGGI)}, atteso ${atteso}`);
  }
  const st = F.statoVuoto();
  const c = F.aggiungiCliente(st, { nome: "S", tipo: "essenziale" }).codice;
  const PRIMA = new Date(2025, 0, 1); // registrazioni fatte quando le date erano nel futuro
  const [g0, g1, g2] = F.AREE[0].misure;
  const [r0, r1] = F.AREE[1].misure;
  let i = 0;
  const ev = (area, misura, documento, prossimoRiesame) => F.aggiungiEvidenza(st, {
    cliente: c, area, misura, ricevuta: ricevutaFinta(documento, i++), tipoDocumento: "tecnico", prossimoRiesame, oggi: PRIMA,
  });
  ev("governance", g0, "politica.pdf", "2026-10-01"); // v1 scaduta, sostituita da v2
  ev("governance", g0, "politica.pdf", "2027-11-02");
  ev("governance", g1, "ruoli.pdf", "2026-10-15"); // scaduto
  ev("governance", g1, "procedura.pdf", "2027-11-02"); // stessa misura, in regola
  ev("governance", g2, "verbale.pdf", "2026-11-20"); // entro 30 giorni
  ev("rischio", r1, "analisi.pdf", "2026-12-03"); // in regola
  // Evidenza registrata prima di questa versione della demo: senza data di riesame.
  st.evidenze.push({ cliente: c, area: "rischio", misura: r0, documento: "vecchio.pdf", tipoDocumento: "tecnico", ricevuta: { ...ricevutaFinta("vecchio.pdf", i++), timestamp_ns: "1" } });
  const [gov, ris] = F.riepilogo(st, c, OGGI);
  assert(gov.scaduti === 1 && gov.entro30 === 1 && gov.mancanti === 0, `governance: ${gov.scaduti} scaduti, ${gov.entro30} entro 30, ${gov.mancanti} gap`);
  assert(gov.misure.map((m) => m.riesame).join() === "ok,scaduto,entro30", `stato per misura: ${gov.misure.map((m) => m.riesame).join()}`);
  assert(ris.scaduti === 0 && ris.entro30 === 0 && ris.mancanti === 1, `rischio: ${ris.scaduti} scaduti, ${ris.entro30} entro 30, ${ris.mancanti} gap`);
  assert(ris.misure[0].evidenze.length === 1 && ris.misure[0].riesame === null, "evidenza senza data contata o persa");
  assert(F.riepilogo(st, c, PRIMA)[0].scaduti === 0, "riesami scaduti prima della scadenza");
});

await controllo("CSV e JSON: responsabile e prossimo riesame in coda", async () => {
  const st = F.statoVuoto();
  const c = F.aggiungiCliente(st, { nome: "T", tipo: "importante" }).codice;
  const misure = F.AREE[2].misure;
  F.aggiungiEvidenza(st, { cliente: c, area: "formazione", misura: misure[0], ricevuta: ricevutaFinta("piano.pdf", 0), tipoDocumento: "tecnico", responsabile: "=Rossi", ...RIESAME });
  F.aggiungiEvidenza(st, { cliente: c, area: "formazione", misura: misure[1], ricevuta: ricevutaFinta("registro.pdf", 1), tipoDocumento: "tecnico", ...RIESAME });
  st.evidenze.push({ cliente: c, area: "formazione", misura: misure[2], documento: "vecchio.pdf", tipoDocumento: "tecnico", ricevuta: { ...ricevutaFinta("vecchio.pdf", 2), timestamp_ns: "2" } });
  const righe = F.esportaCSV(st, c).trimEnd().split("\r\n");
  assert(righe[0].endsWith(",versione_documento,responsabile,prossimo_riesame"), `intestazione: ${righe[0]}`);
  assert(righe[1].endsWith(`,v1,'=Rossi,${RIESAME.prossimoRiesame}`), `responsabile non in coda o formula non neutralizzata: ${righe[1]}`);
  assert(righe[2].endsWith(`,v1,,${RIESAME.prossimoRiesame}`), `responsabile vuoto: ${righe[2]}`);
  assert(righe[3].endsWith(",v1,,"), `evidenza senza riesame: ${righe[3]}`);
  const f = JSON.parse(F.esportaJSON(st, c, { canister: "aaaaa-aa", rootKey: randomBytes(32), prove: new Map() }));
  const visti = f.evidenze.map((e) => [e.responsabile, e.prossimoRiesame]);
  assert(JSON.stringify(visti) === JSON.stringify([["=Rossi", RIESAME.prossimoRiesame], [null, RIESAME.prossimoRiesame], [null, null]]), `JSON: ${JSON.stringify(visti)}`);
});

await controllo("responsabile mai inviato al registro", async () => {
  const st = F.statoVuoto();
  const c = F.aggiungiCliente(st, { nome: "Cliente riservato", tipo: "importante" }).codice;
  const chiamate = [];
  const registro = { registra: async (...a) => { chiamate.push(a); return { id: 9n, timestamp: 1761400000000000009n, entryHash: new Uint8Array(32), nuova: true }; } };
  const contenuto = new TextEncoder().encode("Politica di sicurezza riservata\n");
  const sale = nuovoSale();
  const responsabile = "Niccolò D'Amico";
  const campi = {
    registro, canister: "aaaaa-aa", cliente: c, area: "governance", misura: F.AREE[0].misure[0], documento: "politica-riservata.pdf",
    contenuto, sale, tipoDocumento: "strategico", approvatoIl: "2026-03-15", responsabile, ...RIESAME,
  };
  const { ricevuta, evidenza } = await F.registraEvidenza(st, campi);
  assert(chiamate.length === 1 && chiamate[0].length === 1, `chiamate al registro: ${JSON.stringify(chiamate)}`);
  assert(chiamate[0][0] === await improntaNTC1(sale, contenuto), "al registro non e' andata l'impronta NTC1");
  const inviato = JSON.stringify(chiamate);
  for (const x of [responsabile, "Amico", RIESAME.prossimoRiesame, "politica-riservata", c, "2026-03-15", "strategico", hex(sale)]) {
    assert(!inviato.includes(x), `inviato al registro: ${x}`);
  }
  assert(ricevuta.responsabile === responsabile && ricevuta.prossimo_riesame === RIESAME.prossimoRiesame, "responsabile o riesame assenti dalla ricevuta");
  assert(evidenza.responsabile === responsabile && st.evidenze.length === 1, "evidenza non salvata nel fascicolo");
  // Dati non validi: errore prima di qualunque chiamata al registro.
  for (const errato of [{ prossimoRiesame: "2020-01-01" }, { responsabile: "x".repeat(81) }, { tipoDocumento: undefined }]) {
    let rifiutato = false;
    try { await F.registraEvidenza(st, { ...campi, ...errato }); } catch { rifiutato = true; }
    assert(rifiutato && chiamate.length === 1 && st.evidenze.length === 1, `registrato con dati non validi: ${JSON.stringify(errato)}`);
  }
  // Il registro accetta solo un testo (l'impronta) e la pagina registra solo tramite F.registraEvidenza.
  assert(/registra_impronta: IDL\.Func\(\[IDL\.Text\],/.test(readFileSync(join(RADICE, "demo", "src", "rete.js"), "utf8")), "registra_impronta non accetta piu' solo un testo");
  const app = readFileSync(join(RADICE, "demo", "src", "app.js"), "utf8");
  assert(!/\.registra\(/.test(app) && app.includes("F.registraEvidenza("), "app.js chiama il registro senza passare da F.registraEvidenza");
});

await controllo("azzera: toglie il fascicolo, lascia sessione e tema", async () => {
  const m = new Map();
  const memoria = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  m.set("ic-session-state", "principal|scadenza"); // stato della sessione di @icp-sdk/auth (slots.js)
  m.set("cybervault-demo:tema", "dark");
  const st = F.statoVuoto();
  F.aggiungiCliente(st, { nome: "D", tipo: "importante" });
  assert(F.salva(memoria, st) && F.carica(memoria).clienti.length === 1, "fascicolo non salvato");
  assert(F.azzera(memoria), "azzera non riuscito");
  assert(F.carica(memoria).clienti.length === 0, "fascicolo ancora presente");
  assert(m.get("ic-session-state") === "principal|scadenza" && m.get("cybervault-demo:tema") === "dark", "sessione o tema cancellati");
});

await controllo("nessuna chiave privata nella demo: accesso con Internet Identity (id.ai)", async () => {
  const cartella = join(RADICE, "demo", "src");
  for (const f of readdirSync(cartella).filter((x) => x.endsWith(".js"))) {
    assert(!readFileSync(join(cartella, f), "utf8").includes("Ed25519KeyIdentity"), `${f} usa ancora Ed25519KeyIdentity`);
  }
  const identita = readFileSync(join(cartella, "identita.js"), "utf8").replace(/^\s*\/\/.*$/gm, ""); // solo codice (righe di commento; gli URL restano)
  assert(/import \{[^}]*\bAuthClient\b[^}]*\} from "@icp-sdk\/auth\/client"/.test(identita), "identita.js non importa AuthClient da @icp-sdk/auth/client");
  assert(identita.includes('new AuthClient({ agentOptions: { host: HOST_II } })') && identita.includes('const HOST_II = "https://icp-api.io"'),
    "AuthClient: attesa solo agentOptions.host = https://icp-api.io (II di mainnet, id.ai)");
  assert(!/identityProvider\s*:/.test(identita), "identita.js imposta identityProvider: deve restare https://id.ai/authorize");
});

await controllo("@icp-sdk/auth installata 11.0.0, uguale a package.json", async () => {
  const dichiarata = JSON.parse(readFileSync(join(RADICE, "package.json"), "utf8")).dependencies?.["@icp-sdk/auth"];
  const installata = JSON.parse(readFileSync(join(RADICE, "node_modules", "@icp-sdk", "auth", "package.json"), "utf8")).version;
  assert(dichiarata === "11.0.0" && installata === "11.0.0", `package.json ${dichiarata}, node_modules ${installata}`);
});

// Rapporto di contrasto WCAG 2.x tra due colori #RRGGBB.
function contrasto(a, b) {
  const lum = (h) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
await controllo("contrasto >= 4,5:1 nei temi chiaro e scuro", async () => {
  const css = readFileSync(join(RADICE, "demo", "public", "stile.css"), "utf8");
  const blocco = (inizio) => {
    const i = css.indexOf(inizio);
    assert(i >= 0, `blocco ${inizio} non trovato`);
    const testo = css.slice(i, css.indexOf("}", i));
    return Object.fromEntries([...testo.matchAll(/--([a-z-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((x) => [x[1], x[2]]));
  };
  const temi = {
    chiaro: blocco(":root {"),
    "scuro (sistema)": blocco(':root:not([data-theme="light"]) {'),
    "scuro (scelto)": blocco(':root[data-theme="dark"] {'),
  };
  assert(JSON.stringify(temi["scuro (sistema)"]) === JSON.stringify(temi["scuro (scelto)"]), "i due blocchi del tema scuro sono diversi");
  const coppie = [
    ["testo", "fondo"], ["testo", "superficie"], ["testo", "campo-fondo"], ["testo", "allarme-fondo"],
    ["testo-tenue", "fondo"], ["testo-tenue", "superficie"], ["testo-tenue", "allarme-fondo"],
    ["verificato", "verificato-fondo"], ["verificato", "superficie"], ["verificato", "fondo"],
    ["allarme", "allarme-fondo"], ["allarme", "superficie"], ["allarme", "fondo"],
    ["su-verificato", "verificato"], ["salta-testo", "testo"],
  ];
  const bassi = [];
  for (const [nome, t] of Object.entries(temi)) {
    for (const [a, b] of coppie) {
      assert(t[a] && t[b], `${nome}: manca --${t[a] ? b : a}`);
      const r = contrasto(t[a], t[b]);
      if (r < 4.5) bassi.push(`${nome} ${a}/${b} ${r.toFixed(2)}`);
    }
  }
  assert(!bassi.length, bassi.join("; "));
});

await controllo("build della demo rifiutata fuori dalla rete locale", async () => {
  for (const amb of ["ic", ""]) {
    const env = { ...process.env, ICP_CLI_ENVIRONMENT: amb };
    if (amb === "") delete env.ICP_CLI_ENVIRONMENT;
    const r = spawnSync(process.execPath, [join(RADICE, "demo", "build.mjs")], { env, encoding: "utf8" });
    assert(r.status !== 0 && r.stderr.includes("solo rete locale"), `ambiente "${amb}": uscita ${r.status}, ${r.stderr.trim()}`);
  }
});

await controllo("_headers di sito-demo: stessi header di sicurezza del vecchio canister", async () => {
  const intestazioni = readFileSync(join(RADICE, "demo", "public", "_headers"), "utf8");
  const vecchio = readFileSync(join(RADICE, "demo", "public", ".ic-assets.json5"), "utf8");
  const csp = vecchio.match(/"Content-Security-Policy":\s*"([^"]+)"/)?.[1];
  const pp = vecchio.match(/"Permissions-Policy":\s*"([^"]+)"/)?.[1];
  assert(csp && pp, "CSP o Permissions-Policy non trovate in .ic-assets.json5");
  assert(csp.includes("connect-src 'self';"), "connect-src del vecchio canister cambiato: il confronto va rivisto");
  // Blocco /* : header di .ic-assets.json5 piu' quelli aggiunti da security_policy "hardened".
  const blocco = intestazioni.split(/^\/\*\s*$/m)[1]?.split(/^\s*$/m)[0] ?? "";
  for (const riga of [
    // Unica differenza dal vecchio canister: connect-src aggiunge https://icp-api.io (delega di Internet Identity).
    `Content-Security-Policy: ${csp.replace("connect-src 'self';", "connect-src 'self' https://icp-api.io;")}`,
    `Permissions-Policy: ${pp}`, "X-Frame-Options: DENY",
    "X-Content-Type-Options: nosniff", "Referrer-Policy: same-origin",
    "Strict-Transport-Security: max-age=31536000; includeSubDomains", "X-XSS-Protection: 1; mode=block",
  ]) assert(blocco.split("\n").some((r) => r.trim() === riga), `manca nel blocco /*: ${riga}`);
  const build = readFileSync(join(RADICE, "demo", "build.mjs"), "utf8");
  assert(/\[[^\]]*"_headers"[^\]]*\]\) copyFileSync/.test(build), "demo/build.mjs non copia _headers in dist");
});

// ---------- controlli sulla rete locale ----------

if (!OFFLINE) {
  const idRegistro = opt("--registro") ?? (() => {
    const f = join(RADICE, "demo", ".locale", "registro.txt");
    return existsSync(f) ? readFileSync(f, "utf8").trim() : null;
  })();
  if (!idRegistro) { console.log("FAIL  registro demo: manca demo/.locale/registro.txt (bash demo/avvia.sh)"); process.exit(1); }
  if (!existsSync(CHIAVE)) { console.log("FAIL  identita' di test: esegui prima 'node scripts/test_demo.mjs prepara'"); process.exit(1); }
  const identity = Ed25519KeyIdentity.generate(Uint8Array.from(Buffer.from(JSON.parse(readFileSync(CHIAVE, "utf8")).seme, "hex")));
  // Root key della rete locale (scripts/rete-locale.mjs, nessuna identita'), come i cookie ic_env nel browser.
  let rootKey;
  try { rootKey = rootKeyLocale({ cwd: RADICE }); }
  catch (err) { console.log(`FAIL  ${err.message}`); process.exit(1); }
  const canisterId = Principal.fromText(idRegistro);
  const registro = await creaRegistro({ host: HOST, canisterId, rootKey, identity });

  const documenti = {};
  async function registraDocumento(nome) {
    const contenuto = new TextEncoder().encode(`Evidenza di prova ${nome} ${randomBytes(16).toString("hex")}\n`);
    const sale = nuovoSale();
    const impronta = await improntaNTC1(sale, contenuto);
    const reg = await registro.registra(impronta);
    // "secondo" ha i campi facoltativi del fascicolo: la ricevuta deve restare valida per notarizza.py.
    const extra = nome === "secondo"
      ? { tipoDocumento: "strategico", approvatoIl: "2026-03-15", versioneDocumento: 2, responsabile: "Niccolò D'Amico", ...RIESAME } : {};
    const ricevuta = ricevutaNTC1({ documento: `${nome}.txt`, sale, impronta, registrazione: reg, canister: idRegistro, ...extra });
    documenti[nome] = { contenuto, ricevuta, reg };
    return reg;
  }

  await controllo("registrazione nel registro demo", async () => {
    for (const nome of ["primo", "secondo", "terzo"]) {
      const reg = await registraDocumento(nome);
      assert(reg.nuova, `${nome}: registrazione non nuova`);
      const scarto = Math.abs(Date.now() - Number(reg.timestamp / 1_000_000n));
      assert(scarto < 5 * 60_000, `${nome}: data dell'evento lontana ${scarto} ms dall'ora attuale`);
    }
    const { primo, secondo, terzo } = documenti;
    assert(primo.reg.id < secondo.reg.id && secondo.reg.id < terzo.reg.id, "numeri di evento non crescenti");
    console.log(`      eventi ${primo.reg.id}, ${secondo.reg.id}, ${terzo.reg.id}`);
  });

  const s = () => documenti.secondo ?? (() => { throw new Error("registrazione non riuscita"); })();
  await controllo("verifica superata (firma della rete + witness)", async () => {
    const r = await verificaDocumento({ registro, rootKey, ricevuta: s().ricevuta, contenuto: s().contenuto });
    assert(r.esito === "superata", `esito ${r.esito}${r.motivo ? ": " + r.motivo : ""}`);
    assert(r.stato === "attiva", `stato ${r.stato}`);
    assert(r.prova.archivio === false, "la verifica dal vivo e' in modalita' archivio");
  });

  await controllo("certificato vecchio: rifiutato dal vivo, accettato in archivio", async () => {
    const prova = await registro.provaEvento(s().reg.id);
    const ora = Date.now;
    Date.now = () => ora() + 2 * FRESCHEZZA_MS; // la libreria confronta il certificato con Date.now()
    try {
      let errore = null;
      try { await verificaProva(prova, { canisterId, rootKey }); } catch (err) { errore = err; }
      assert(errore, "certificato di 10 minuti fa accettato nella verifica dal vivo");
      // Rifiutato proprio per l'eta' della firma, non per witness, root key o altro.
      assert(errore instanceof ErroreVerifica && errore.message.includes("fuori dai 5 minuti"),
        `rifiutato per un altro motivo: ${errore?.message ?? errore}`);
      const p = await verificaProva(prova, { canisterId, rootKey, archivio: true });
      assert(p.archivio === true, "modalita' archivio non riportata");
    } finally { Date.now = ora; }
  });

  await controllo("file modificato di un byte: manomesso", async () => {
    const alterato = Uint8Array.from(s().contenuto);
    alterato[0] ^= 1;
    const r = await verificaDocumento({ registro, rootKey, ricevuta: s().ricevuta, contenuto: alterato });
    assert(r.esito === "manomesso", `esito ${r.esito}`);
    assert(r.registrata === s().ricevuta.impronta && r.impronta !== r.registrata, "impronte non riportate");
    assert(await registro.verificaImpronta(r.impronta) === null, "l'impronta alterata risulta registrata");
  });

  await controllo("catena collegata a precedente e successivo", async () => {
    const k = await catenaAttorno(registro, s().reg.id);
    assert(k.precedente && k.successivo, "manca il precedente o il successivo");
    assert(k.collegatoPrima && k.collegatoDopo && k.integri, "collegamenti o hash non validi");
    assert(k.evento.impronta === s().ricevuta.impronta, "l'evento non e' quello registrato");
  });

  await controllo("fascicolo JSON riverificato offline", async () => {
    const st = F.statoVuoto();
    const c = F.aggiungiCliente(st, { nome: "Cliente di prova", tipo: "importante" });
    const prove = new Map();
    for (const [i, d] of [documenti.primo, s()].entries()) {
      F.aggiungiEvidenza(st, { cliente: c.codice, area: "backup", misura: F.AREE[3].misure[i], ricevuta: d.ricevuta, tipoDocumento: "tecnico", ...RIESAME });
      prove.set(d.ricevuta.id, await registro.provaEvento(d.reg.id));
    }
    const testo = F.esportaJSON(st, c.codice, { canister: idRegistro, rootKey, prove });
    assert(!testo.includes("Cliente di prova"), "il JSON contiene il nome del cliente");
    const { esiti, avviso } = await F.verificaFascicolo(testo);
    assert(esiti.length === 2, `attese 2 evidenze verificate, trovate ${esiti.length}`);
    assert(avviso === F.AVVISO_ROOT_KEY_LOCALE, "manca l'avviso sulla root key presa dal file");
    // Un fascicolo alterato non deve passare.
    const alterato = testo.replace(s().ricevuta.impronta, "0".repeat(64));
    let rifiutato = false;
    try { await F.verificaFascicolo(alterato); } catch { rifiutato = true; }
    assert(rifiutato, "fascicolo alterato accettato");
  });

  await controllo("ricevuta della demo valida per notarizza.py", async () => {
    const file = join(RUN, "secondo.txt");
    writeFileSync(file, s().contenuto);
    writeFileSync(`${file}.ricevuta.json`, jsonConInteri(s().ricevuta), { mode: 0o600 });
    assert(leggiRicevuta(readFileSync(`${file}.ricevuta.json`, "utf8")).timestamp_ns === s().reg.timestamp, "timestamp della ricevuta alterato");
    assert(s().ricevuta.tipo_documento === "strategico" && s().ricevuta.responsabile && s().ricevuta.prossimo_riesame,
      "la ricevuta di prova non ha i campi facoltativi");
    const r = spawnSync("python3", ["-I", join(RADICE, "scripts", "notarizza.py"), "verifica", file, `${file}.ricevuta.json`], {
      cwd: RADICE, encoding: "utf8", env: { ...process.env, CANISTER: idRegistro, ICP_NETWORK: "local" },
    });
    assert(r.status === 0 && r.stdout.includes("VALIDO:"), (r.stdout + r.stderr).trim().split("\n").slice(-2).join(" | "));
  });

  await controllo("registro demo esegue il Wasm verificato", async () => {
    const atteso = execFileSync("bash", [join(RADICE, "scripts", "build_verificabile.sh"), "--solo-hash"], { cwd: RADICE, encoding: "utf8" }).trim().split("\n").at(-1);
    const st = await CanisterStatus.request({ canisterId, agent: registro.agent, paths: ["module_hash"] });
    const modulo = String(st.get("module_hash") ?? "").replace(/^0x/, "").toLowerCase();
    assert(/^[0-9a-f]{64}$/.test(atteso), `hash ricostruito non valido: ${atteso}`);
    assert(modulo === atteso, `module hash ${modulo}, Wasm ricostruito ${atteso}`);
    console.log(`      BUILD VERIFICATA (registro demo): ${atteso}`);
  });
}

console.log(`\nDEMO: Riuscite ${riuscite}  Fallite ${fallite}${OFFLINE ? "  (offline: controlli sulla rete saltati)" : ""}`);
process.exit(fallite === 0 ? 0 : 1);

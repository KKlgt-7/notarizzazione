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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CanisterStatus } from "@icp-sdk/core/agent";
import { Ed25519KeyIdentity } from "@icp-sdk/core/identity";
import { Principal } from "@icp-sdk/core/principal";
import * as F from "../demo/src/fascicolo.js";
import { hex, improntaNTC1, jsonConInteri, leggiRicevuta, nuovoSale, ricevutaNTC1 } from "../demo/src/impronta.js";
import { creaRegistro } from "../demo/src/rete.js";
import { catenaAttorno, hashNT1, verificaDocumento } from "../demo/src/verifica.js";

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
    F.aggiungiEvidenza(stato, { cliente: c.codice, area: "governance", misura: F.AREE[0].misure[i], ricevuta });
  }
  const csv = F.esportaCSV(stato, c.codice);
  for (const s of sali) assert(!csv.includes(s), "il CSV contiene un sale");
  assert(!csv.includes("Cliente di prova"), "il CSV contiene il nome del cliente");
  const righe = csv.trimEnd().split("\r\n");
  assert(righe.length === 4, `attese 4 righe, trovate ${righe.length}`);
  assert(righe[0].startsWith("cliente,tipo_soggetto,area,misura,documento,evento,data_utc,impronta"), "intestazione inattesa");
  assert(righe[2].includes(`"'=HYPERLINK(""x"")"`), "formula non neutralizzata");
  assert(righe[3].includes('"verbale, firmato.pdf"'), "virgola non protetta");
});

await controllo("build della demo rifiutata fuori dalla rete locale", async () => {
  for (const amb of ["ic", ""]) {
    const env = { ...process.env, ICP_CLI_ENVIRONMENT: amb };
    if (amb === "") delete env.ICP_CLI_ENVIRONMENT;
    const r = spawnSync(process.execPath, [join(RADICE, "demo", "build.mjs")], { env, encoding: "utf8" });
    assert(r.status !== 0 && r.stderr.includes("solo rete locale"), `ambiente "${amb}": uscita ${r.status}, ${r.stderr.trim()}`);
  }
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
  // Root key della rete locale da `icp network status` (nessuna identita'), come i cookie ic_env nel browser.
  const stato = execFileSync("icp", ["network", "status", "--json"], { cwd: RADICE, encoding: "utf8" });
  const rk = JSON.parse(stato).root_key ?? stato.match(/"root_key"\s*:\s*"([0-9a-f]+)"/)?.[1];
  assert(rk, "root key locale non trovata");
  const rootKey = Uint8Array.from(Buffer.from(rk, "hex"));
  const canisterId = Principal.fromText(idRegistro);
  const registro = await creaRegistro({ host: HOST, canisterId, rootKey, identity });

  const documenti = {};
  async function registraDocumento(nome) {
    const contenuto = new TextEncoder().encode(`Evidenza di prova ${nome} ${randomBytes(16).toString("hex")}\n`);
    const sale = nuovoSale();
    const impronta = await improntaNTC1(sale, contenuto);
    const reg = await registro.registra(impronta);
    const ricevuta = ricevutaNTC1({ documento: `${nome}.txt`, sale, impronta, registrazione: reg, canister: idRegistro });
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
      F.aggiungiEvidenza(st, { cliente: c.codice, area: "backup", misura: F.AREE[3].misure[i], ricevuta: d.ricevuta });
      prove.set(d.ricevuta.id, await registro.provaEvento(d.reg.id));
    }
    const testo = F.esportaJSON(st, c.codice, { canister: idRegistro, rootKey, prove });
    assert(!testo.includes("Cliente di prova"), "il JSON contiene il nome del cliente");
    const esiti = await F.verificaFascicolo(testo);
    assert(esiti.length === 2, `attese 2 evidenze verificate, trovate ${esiti.length}`);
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

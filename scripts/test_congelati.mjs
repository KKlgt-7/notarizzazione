#!/usr/bin/env node
// File congelati di Cybervault: controlli offline, nessuna rete, nessun icp.
//
//   node scripts/test_congelati.mjs
//
// - src/migrations/: le migrazioni gia' applicate non si modificano mai (hash fissati).
// - src/certificazione/: src/migrations/20261019_090000.mo (gia' applicata) importa CertTree, che usa i tipi
//   di MerkleTree, che importa Dyadic. Se cambiassero, cambierebbe il significato di una migrazione
//   applicata. Un cambiamento davvero necessario deve lasciare identici CertTree.Store / MerkleTree.Tree,
//   passare mops check-stable e aggiornare qui l'hash nello stesso commit, spiegando perche'.
// - Root key della rete locale letta solo da scripts/rete-locale.mjs.
//
// CONGELATI_RADICE (solo per i test): radice alternativa del progetto, per esempio una copia in /tmp.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RADICE = process.env.CONGELATI_RADICE ?? join(dirname(fileURLToPath(import.meta.url)), "..");

// Hash al tag v0.12.0 (git diff --stat v0.12.0 -- src vuoto il 30/10/2026).
const MIGRAZIONI = {
  "20261018_120000.mo": "2c97a00d80a34204ac3d61bf1ecdf1be64e700a8ff69cb847eef49992b87bacc",
  "20261019_090000.mo": "acdba10455c92fadf07755ca0dd96c1ee6e136edb17fbdde7370366967cf33a6",
};
const CERTIFICAZIONE = {
  "CertTree.mo": "913415b79e6facfc4a91a1a81ea50102e77a949db10f9ec4a410ea8cf0b9a1e3",
  "MerkleTree.mo": "0e7fbd878ec6f5fad4e21c0e271d911ceb383e88deca4ad9635abbf79c4c8fdb",
  "Dyadic.mo": "b34b33c664b9b67f2dacc45cc54b5f836d73762c84f82992dec7de02c1362b6d",
};
// Import attesi in ogni migrazione applicata: un import nuovo va congelato anche lui.
const IMPORT_MIGRAZIONI = {
  "20261018_120000.mo": ["mo:core/Blob", "mo:core/List", "mo:core/Map"],
  "20261019_090000.mo": ["../certificazione/CertTree"],
};

let riuscite = 0; let fallite = 0; let avvisi = 0;
const assert = (c, m) => { if (!c) throw new Error(m); };
const avviso = (m) => { console.log(`AVVISO ${m}`); avvisi++; };
function controllo(nome, f) {
  try { f(); console.log(`OK    ${nome}`); riuscite++; }
  catch (e) { console.log(`FAIL  ${nome}: ${e?.message ?? e}`); fallite++; }
}
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

function confrontaHash(cartella, attesi, perche) {
  const diversi = Object.entries(attesi).filter(([f, h]) => sha256(join(RADICE, cartella, f)) !== h).map(([f]) => f);
  assert(!diversi.length, `${diversi.map((f) => `${cartella}/${f}`).join(", ")} modificato: ${perche}`);
}

controllo("migrazioni applicate invariate", () => {
  confrontaHash("src/migrations", MIGRAZIONI,
    "una migrazione gia' applicata non si modifica mai; ogni cambio va in un nuovo file con timestamp successivo");
});

// Applicate mancanti o rinominate: errore. Una sola migrazione nuova (in lavorazione): avviso, non errore.
// Piu' di una nuova: errore, come check-limit = 1 (le modifiche vanno unite nell'unica migrazione in sospeso).
controllo("migrazioni applicate presenti, al massimo una nuova", () => {
  const presenti = readdirSync(join(RADICE, "src", "migrations")).filter((f) => f.endsWith(".mo")).sort();
  const mancanti = Object.keys(MIGRAZIONI).filter((f) => !presenti.includes(f));
  assert(!mancanti.length, `${mancanti.join(", ")} mancante: una migrazione applicata non si cancella ne' si rinomina`);
  const nuove = presenti.filter((f) => !(f in MIGRAZIONI));
  assert(nuove.length <= 1, `${nuove.length} migrazioni nuove (${nuove.join(", ")}): al massimo una per build, ` +
    "unisci le modifiche nell'unica migrazione in sospeso (check-limit = 1)");
  for (const f of nuove) avviso(`migrazione nuova ${f} non ancora congelata: dopo il deploy aggiungi il suo hash qui`);
});

controllo("import delle migrazioni applicate invariati", () => {
  for (const [f, attesi] of Object.entries(IMPORT_MIGRAZIONI)) {
    const testo = readFileSync(join(RADICE, "src", "migrations", f), "utf8");
    const trovati = [...testo.matchAll(/^\s*import\s+\w+\s+"([^"]+)"/gm)].map((m) => m[1]).sort();
    assert(JSON.stringify(trovati) === JSON.stringify([...attesi].sort()), `${f}: import ${JSON.stringify(trovati)}, attesi ${JSON.stringify(attesi)}`);
  }
});

controllo("src/certificazione congelata (importata dalla migrazione 20261019_090000)", () => {
  confrontaHash("src/certificazione", CERTIFICAZIONE,
    "importato da src/migrations/20261019_090000.mo (gia' applicata): non modificarlo. Se e' davvero necessario, " +
    "CertTree.Store / MerkleTree.Tree devono restare identici, mops check-stable deve passare e l'hash qui si " +
    "aggiorna nello stesso commit, spiegando perche'");
});

controllo("root key della rete locale letta solo da scripts/rete-locale.mjs", () => {
  const cartella = join(RADICE, "scripts");
  const vietato = /root_key|"network",\s*"status"|shouldFetchRootKey\s*:|fetchRootKey\(/;
  const colpevoli = readdirSync(cartella)
    .filter((f) => f.endsWith(".mjs") && f !== "rete-locale.mjs" && f !== "test_congelati.mjs")
    .filter((f) => vietato.test(readFileSync(join(cartella, f), "utf8")));
  assert(!colpevoli.length, `${colpevoli.join(", ")}: usare rootKeyLocale() di scripts/rete-locale.mjs`);
});

console.log(`\nCONGELATI: Riuscite ${riuscite}  Fallite ${fallite}${avvisi ? `  Avvisi ${avvisi}` : ""}`);
process.exit(fallite ? 1 : 0);

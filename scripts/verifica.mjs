#!/usr/bin/env node
// Verifica completa di Cybervault con la libreria ufficiale DFINITY (@icp-sdk/core):
//  1. scarica gli eventi a pagine (query eventi_pagina) e ricalcola la catena NT1;
//  2. verifica che la testa ricalcolata sia quella firmata dalla subnet (certified data).
// Uso:  node scripts/verifica.mjs [--rete ic] [--canister <id>]
// Default: rete locale (http://localhost:8000), canister "notarizzazione" risolto con icp.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Actor, HttpAgent, Certificate, lookupResultToBuffer, uint8Equals } from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";

const args = process.argv.slice(2);
const opt = (nome) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : undefined; };
const MAINNET = opt("--rete") === "ic";
const PAGINA = 100n;
const fail = (m) => { console.error("NON VALIDO: " + m); process.exit(1); };

const idlFactory = ({ IDL }) => {
  const EventoPubblico = IDL.Record({
    id: IDL.Nat,
    timestamp: IDL.Int,
    tipo: IDL.Variant({ registrata: IDL.Null, revocata: IDL.Null }),
    rif: IDL.Opt(IDL.Nat),
    impronta: IDL.Text,
    prevHash: IDL.Vec(IDL.Nat8),
    entryHash: IDL.Vec(IDL.Nat8),
  });
  const TestaCertificata = IDL.Record({
    lunghezza: IDL.Nat,
    entryHash: IDL.Vec(IDL.Nat8),
    certificato: IDL.Opt(IDL.Vec(IDL.Nat8)),
  });
  return IDL.Service({
    eventi_pagina: IDL.Func([IDL.Nat, IDL.Nat], [IDL.Vec(EventoPubblico)], ["query"]),
    testa_certificata: IDL.Func([], [TestaCertificata], ["query"]),
  });
};

const bytes = (x) => Uint8Array.from(x);
const hex = (u) => Buffer.from(u).toString("hex");

function trova(obj, chiave) {
  if (obj && typeof obj === "object") {
    if (chiave in obj) return obj[chiave];
    for (const v of Object.values(obj)) { const r = trova(v, chiave); if (r) return r; }
  }
  return null;
}

// --canister accetta un ID (es. 4caro-...) oppure un nome del progetto (es. notarizzazione)
const risolvi = (nome) => execFileSync("icp", ["canister", "status", nome, "--id-only",
  ...(MAINNET ? ["-e", "ic"] : [])], { encoding: "utf8" }).trim();
let canisterId = (opt("--canister") ?? "notarizzazione").trim();
let principal;
try { principal = Principal.fromText(canisterId); }
catch { canisterId = risolvi(canisterId); principal = Principal.fromText(canisterId); }

let agent, rootKey;
if (MAINNET) {
  agent = await HttpAgent.create({ host: "https://icp-api.io" });
  rootKey = agent.rootKey;
} else {
  agent = await HttpAgent.create({ host: process.env.ICP_HOST ?? "http://localhost:8000", shouldFetchRootKey: true });
  rootKey = agent.rootKey;
  if (!rootKey) {
    const st = JSON.parse(execFileSync("icp", ["network", "status", "--json"], { encoding: "utf8" }));
    const rk = trova(st, "root_key");
    if (!rk) fail("root key locale non trovata");
    rootKey = Uint8Array.from(Buffer.from(rk, "hex"));
  }
}
const actor = Actor.createActor(idlFactory, { agent, canisterId: principal });

// 1. Catena
const testa = await actor.testa_certificata();
const n = BigInt(testa.lunghezza);
let prev = new Uint8Array(0);
let atteso = 0n;
while (atteso < n) {
  const pagina = await actor.eventi_pagina(atteso, PAGINA);
  if (pagina.length === 0) fail(`eventi mancanti dall'id ${atteso}`);
  for (const e of pagina) {
    if (BigInt(e.id) !== atteso) fail(`atteso evento ${atteso}, ricevuto ${e.id}`);
    const tipo = "registrata" in e.tipo ? "R" : "V";
    const rif = e.rif.length ? e.rif[0].toString() : "-";
    const corpo = `NT1|${e.id}|${e.timestamp}|${tipo}|${rif}|${e.impronta}`;
    const h = new Uint8Array(createHash("sha256").update(prev).update(corpo, "utf8").digest());
    if (!uint8Equals(bytes(e.prevHash), prev) || !uint8Equals(bytes(e.entryHash), h)) {
      fail(`catena alterata all'evento ${e.id}`);
    }
    prev = h;
    atteso += 1n;
  }
}
if (!uint8Equals(prev, bytes(testa.entryHash))) fail("la testa non corrisponde all'ultimo evento");
console.log(`CATENA OK: ${n} eventi, testa ${hex(prev)}`);

// 2. Certificato della testa (firma della subnet, freschezza ~5 minuti)
if (!testa.certificato.length) fail("nessun certificato (la chiamata deve essere una query)");
const cert = await Certificate.create({
  certificate: bytes(testa.certificato[0]),
  rootKey,
  principal: { canisterId: principal },
});
const certificata = lookupResultToBuffer(
  cert.lookup_path(["canister", principal.toUint8Array(), "certified_data"]),
);
if (!certificata || !uint8Equals(bytes(certificata), prev)) fail("la testa ricalcolata non e' quella certificata");
console.log(`CERTIFICATO OK: testa firmata dalla subnet (canister ${canisterId}${MAINNET ? ", mainnet" : ", locale"})`);

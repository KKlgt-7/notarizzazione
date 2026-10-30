#!/usr/bin/env node
// Verifica indipendente di Cybervault (v0.8) con le librerie ufficiali DFINITY:
//   @icp-sdk/core (agent, Candid) e @dfinity/certificate-verification (firma, freschezza, witness).
//
// Uso:
//   node scripts/verifica.mjs [--rete ic] [--canister <id|nome>]            catena completa + testa certificata
//   node scripts/verifica.mjs [--rete ic] [--canister <id|nome>] --evento N  prova del solo evento N
//   --archivio   non rifiuta certificati vecchi (prove conservate): prima dell'esito stampa
//                "MODALITÀ ARCHIVIO: freschezza non controllata, certificato del <data>"
// Rete locale: root key sempre da `icp network status --json`, mai scaricata dal replica.
//
// Albero certificato del canister (radice = certified_data):
//   ["eventi", be64(id)] -> entryHash   ["testa"] -> testa   ["lunghezza"] -> be64(n)
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  Actor, HttpAgent, Certificate, lookup_path, LookupPathStatus, lookupResultToBuffer, uint8Equals,
} from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";
import { PipeArrayBuffer, lebDecode } from "@icp-sdk/core/candid";
import { verifyCertification } from "@dfinity/certificate-verification";

const args = process.argv.slice(2);
const opt = (nome) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : undefined; };
const MAINNET = opt("--rete") === "ic";
const ARCHIVIO = args.includes("--archivio");
const EVENTO = opt("--evento");
const PAGINA = 100n;
const FRESCHEZZA_MS = 5 * 60 * 1000;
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
    witness: IDL.Vec(IDL.Nat8),
  });
  const ProvaEvento = IDL.Record({
    evento: EventoPubblico,
    certificato: IDL.Opt(IDL.Vec(IDL.Nat8)),
    witness: IDL.Vec(IDL.Nat8),
  });
  return IDL.Service({
    eventi_pagina: IDL.Func([IDL.Nat, IDL.Nat], [IDL.Vec(EventoPubblico)], ["query"]),
    testa_certificata: IDL.Func([], [TestaCertificata], ["query"]),
    prova_evento: IDL.Func([IDL.Nat], [IDL.Opt(ProvaEvento)], ["query"]),
  });
};

const bytes = (x) => Uint8Array.from(x);
const hex = (u) => Buffer.from(u).toString("hex");
const utf8 = (s) => new TextEncoder().encode(s);
const be64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return new Uint8Array(b); };

function hashNT1(e, prev) {
  const tipo = "registrata" in e.tipo ? "R" : "V";
  const rif = e.rif.length ? e.rif[0].toString() : "-";
  const corpo = `NT1|${e.id}|${e.timestamp}|${tipo}|${rif}|${e.impronta}`;
  return new Uint8Array(createHash("sha256").update(prev).update(corpo, "utf8").digest());
}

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
  rootKey = agent.rootKey; // chiave radice IC integrata nella libreria, mai scaricata
} else {
  const st = JSON.parse(execFileSync("icp", ["network", "status", "--json"], { encoding: "utf8" }));
  const rk = trova(st, "root_key");
  if (!rk) fail("root key locale non trovata");
  rootKey = Uint8Array.from(Buffer.from(rk, "hex"));
  agent = await HttpAgent.create({ host: process.env.ICP_HOST ?? "http://localhost:8000", rootKey });
}
const actor = Actor.createActor(idlFactory, { agent, canisterId: principal });

// Verifica firma della subnet + freschezza + witness; restituisce l'albero e la data del certificato.
async function albero(certificato, witness) {
  if (!certificato.length) fail("nessun certificato (la chiamata deve essere una query)");
  const encodedCertificate = bytes(certificato[0]);
  let tree;
  try {
    tree = await verifyCertification({
      canisterId: principal,
      encodedCertificate,
      encodedTree: bytes(witness),
      rootKey,
      maxCertificateTimeOffsetMs: ARCHIVIO ? Number.MAX_SAFE_INTEGER : FRESCHEZZA_MS,
    });
  } catch (err) { fail("certificato o witness non validi: " + (err?.message ?? err)); }
  const cert = await Certificate.create({
    certificate: encodedCertificate, rootKey, principal: { canisterId: principal }, disableTimeVerification: true,
  });
  const ns = lebDecode(new PipeArrayBuffer(lookupResultToBuffer(cert.lookup_path(["time"]))));
  return { tree, data: new Date(Number(ns / 1_000_000n)).toISOString() };
}

// Solo "Found" e' una prova. "Absent" prova l'assenza; "Unknown"/"Error" = witness che non copre la chiave.
function leggi(tree, path, cosa) {
  const r = lookup_path(path, tree);
  if (r.status === LookupPathStatus.Found) return bytes(r.value);
  if (r.status === LookupPathStatus.Absent) fail(`${cosa}: assente dall'albero certificato`);
  fail(`${cosa}: il witness non copre la chiave (${r.status})`);
}

const dove = `canister ${canisterId}${MAINNET ? ", mainnet" : ", locale"}`;
const avvisoArchivio = (data) => { if (ARCHIVIO) console.log(`MODALITÀ ARCHIVIO: freschezza non controllata, certificato del ${data}`); };

if (EVENTO !== undefined) {
  // Prova di un singolo evento: non serve scaricare la catena.
  const id = BigInt(EVENTO);
  const r = await actor.prova_evento(id);
  if (!r.length) fail(`evento ${id} inesistente o non ancora certificato (backfill in corso?)`);
  const { evento: e, certificato, witness } = r[0];
  if (BigInt(e.id) !== id) fail(`chiesto evento ${id}, ricevuto ${e.id}`);
  const h = hashNT1(e, bytes(e.prevHash));
  if (!uint8Equals(h, bytes(e.entryHash))) fail("l'hash NT1 ricalcolato non corrisponde all'evento");
  const { tree, data } = await albero(certificato, witness);
  const certificato_h = leggi(tree, [utf8("eventi"), be64(id)], `evento ${id}`);
  if (!uint8Equals(certificato_h, h)) fail("l'evento non corrisponde a quello certificato");
  const n = Buffer.from(leggi(tree, [utf8("lunghezza")], "lunghezza")).readBigUInt64BE();
  avvisoArchivio(data);
  console.log(`PROVA EVENTO OK: evento ${id} (${"registrata" in e.tipo ? "registrata" : "revocata"}, impronta ${e.impronta})`);
  console.log(`  entryHash ${hex(h)}`);
  console.log(`  certificato dalla subnet il ${data}, catena di ${n} eventi (${dove})`);
  process.exit(0);
}

// 1. Catena completa
const testa = await actor.testa_certificata();
const n = BigInt(testa.lunghezza);
let prev = new Uint8Array(0);
let atteso = 0n;
while (atteso < n) {
  const pagina = await actor.eventi_pagina(atteso, PAGINA);
  if (pagina.length === 0) fail(`eventi mancanti dall'id ${atteso}`);
  for (const e of pagina) {
    if (BigInt(e.id) !== atteso) fail(`atteso evento ${atteso}, ricevuto ${e.id}`);
    const h = hashNT1(e, prev);
    if (!uint8Equals(bytes(e.prevHash), prev) || !uint8Equals(bytes(e.entryHash), h)) {
      fail(`catena alterata all'evento ${e.id}`);
    }
    prev = h;
    atteso += 1n;
  }
}
if (!uint8Equals(prev, bytes(testa.entryHash))) fail("la testa non corrisponde all'ultimo evento");
console.log(`CATENA OK: ${n} eventi, testa ${hex(prev)}`);

// 2. Testa e lunghezza dentro l'albero firmato dalla subnet
const { tree, data } = await albero(testa.certificato, testa.witness);
if (!uint8Equals(leggi(tree, [utf8("testa")], "testa"), prev)) fail("la testa ricalcolata non e' quella certificata (backfill completato?)");
if (!uint8Equals(leggi(tree, [utf8("lunghezza")], "lunghezza"), be64(n))) fail("la lunghezza certificata non corrisponde");
avvisoArchivio(data);
console.log(`CERTIFICATO OK: testa e lunghezza firmate dalla subnet il ${data} (${dove})`);

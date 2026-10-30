#!/usr/bin/env node
// Esportazione e verifica OFFLINE del registro di un canister Cybervault.
//
//   node scripts/esporta.mjs esporta --canister <id> --out <file.json> [--rete ic]
//   node scripts/esporta.mjs verifica <file.json>
//
// Il file contiene la catena NT1 completa e il certificato della subnet sulla testa (con witness).
// E' la prova che l'impresa conserva quando il suo canister viene chiuso: la firma della subnet
// resta verificabile anche quando il canister non esiste piu'.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { Actor, HttpAgent, Certificate, lookup_path, LookupPathStatus, lookupResultToBuffer, uint8Equals } from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";
import { PipeArrayBuffer, lebDecode } from "@icp-sdk/core/candid";
import { verifyCertification } from "@dfinity/certificate-verification";

const [cmd, ...args] = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const fail = (m) => { console.error("NON VALIDO: " + m); process.exit(1); };
const hex = (u) => Buffer.from(u).toString("hex");
const unhex = (s) => Uint8Array.from(Buffer.from(s, "hex"));
const utf8 = (s) => new TextEncoder().encode(s);
const be64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return new Uint8Array(b); };
const FORMATO = "cybervault-export-1";

const idlFactory = ({ IDL }) => {
  const EventoPubblico = IDL.Record({
    id: IDL.Nat, timestamp: IDL.Int, tipo: IDL.Variant({ registrata: IDL.Null, revocata: IDL.Null }),
    rif: IDL.Opt(IDL.Nat), impronta: IDL.Text, prevHash: IDL.Vec(IDL.Nat8), entryHash: IDL.Vec(IDL.Nat8),
  });
  return IDL.Service({
    eventi_pagina: IDL.Func([IDL.Nat, IDL.Nat], [IDL.Vec(EventoPubblico)], ["query"]),
    testa_certificata: IDL.Func([], [IDL.Record({
      lunghezza: IDL.Nat, entryHash: IDL.Vec(IDL.Nat8), certificato: IDL.Opt(IDL.Vec(IDL.Nat8)), witness: IDL.Vec(IDL.Nat8),
    })], ["query"]),
  });
};

function hashNT1(e, prev) {
  const corpo = `NT1|${e.id}|${e.timestamp}|${e.tipo === "registrata" ? "R" : "V"}|${e.rif ?? "-"}|${e.impronta}`;
  return new Uint8Array(createHash("sha256").update(prev).update(corpo, "utf8").digest());
}

function rootKeyLocale() {
  const trova = (o, k) => { if (o && typeof o === "object") { if (k in o) return o[k]; for (const v of Object.values(o)) { const r = trova(v, k); if (r) return r; } } return null; };
  const rk = trova(JSON.parse(execFileSync("icp", ["network", "status", "--json"], { encoding: "utf8" })), "root_key");
  return rk ? unhex(rk) : fail("root key locale non trovata");
}

async function mainnetRootKey() {
  return (await HttpAgent.create({ host: "https://icp-api.io" })).rootKey; // chiave radice IC integrata nella libreria
}

if (cmd === "esporta") {
  const MAINNET = opt("--rete") === "ic";
  const out = opt("--out"); if (!out) fail("manca --out");
  const canisterId = Principal.fromText(opt("--canister") ?? fail("manca --canister"));
  // Rete locale: root key da `icp network status`, mai scaricata dal replica.
  const chiaveLocale = MAINNET ? null : rootKeyLocale();
  const agent = MAINNET
    ? await HttpAgent.create({ host: "https://icp-api.io" })
    : await HttpAgent.create({ host: process.env.ICP_HOST ?? "http://localhost:8000", rootKey: chiaveLocale });
  const actor = Actor.createActor(idlFactory, { agent, canisterId });
  const testa = await actor.testa_certificata();
  if (!testa.certificato.length) fail("nessun certificato");
  const n = BigInt(testa.lunghezza);
  const eventi = [];
  let prev = new Uint8Array(0);
  for (let da = 0n; da < n; da += 100n) {
    const quanti = n - da < 100n ? n - da : 100n;
    for (const e of await actor.eventi_pagina(da, quanti)) {
      const ev = {
        id: e.id.toString(), timestamp: e.timestamp.toString(), tipo: "registrata" in e.tipo ? "registrata" : "revocata",
        rif: e.rif.length ? e.rif[0].toString() : null, impronta: e.impronta,
        prevHash: hex(Uint8Array.from(e.prevHash)), entryHash: hex(Uint8Array.from(e.entryHash)),
      };
      if (BigInt(ev.id) !== BigInt(eventi.length)) fail(`evento fuori ordine: ${ev.id}`);
      prev = hashNT1(ev, prev);
      if (hex(prev) !== ev.entryHash) fail(`catena alterata all'evento ${ev.id}`);
      eventi.push(ev);
    }
  }
  if (BigInt(eventi.length) !== n || hex(prev) !== hex(Uint8Array.from(testa.entryHash))) fail("eventi incompleti");
  const file = {
    formato: FORMATO, rete: MAINNET ? "mainnet" : "locale", canisterId: canisterId.toText(),
    esportatoIl: new Date().toISOString(), lunghezza: n.toString(), testa: hex(prev),
    certificato: hex(Uint8Array.from(testa.certificato[0])), witness: hex(Uint8Array.from(testa.witness)),
    ...(MAINNET ? {} : { rootKeyLocale: hex(chiaveLocale) }),
    eventi,
  };
  writeFileSync(out, JSON.stringify(file, null, 1));
  console.log(`ESPORTATO: ${n} eventi del canister ${file.canisterId} in ${out}`);
} else if (cmd === "verifica") {
  const f = JSON.parse(readFileSync(args[0] ?? fail("manca il file"), "utf8"));
  if (f.formato !== FORMATO) fail("formato sconosciuto");
  // Mainnet: chiave radice dell'IC integrata nella libreria, MAI quella scritta nel file.
  const rootKey = f.rete === "mainnet" ? await mainnetRootKey() : unhex(f.rootKeyLocale ?? fail("manca la chiave locale"));
  let prev = new Uint8Array(0);
  f.eventi.forEach((e, i) => {
    if (BigInt(e.id) !== BigInt(i)) fail(`evento fuori ordine: ${e.id}`);
    if (e.prevHash !== hex(prev)) fail(`collegamento rotto all'evento ${e.id}`);
    prev = hashNT1(e, prev);
    if (hex(prev) !== e.entryHash) fail(`catena alterata all'evento ${e.id}`);
  });
  if (BigInt(f.eventi.length) !== BigInt(f.lunghezza) || hex(prev) !== f.testa) fail("la testa non corrisponde agli eventi");
  const canisterId = Principal.fromText(f.canisterId);
  let tree;
  try {
    tree = await verifyCertification({
      canisterId, encodedCertificate: unhex(f.certificato), encodedTree: unhex(f.witness), rootKey,
      maxCertificateTimeOffsetMs: Number.MAX_SAFE_INTEGER, // prova d'archivio: si riporta la data, non si rifiuta
    });
  } catch (err) { fail("certificato o witness non validi: " + (err?.message ?? err)); }
  const leggi = (path, cosa) => {
    const r = lookup_path(path, tree);
    if (r.status !== LookupPathStatus.Found) fail(`${cosa}: non presente nell'albero certificato (${r.status})`);
    return Uint8Array.from(r.value);
  };
  if (!uint8Equals(leggi([utf8("testa")], "testa"), prev)) fail("la testa non e' quella certificata");
  if (!uint8Equals(leggi([utf8("lunghezza")], "lunghezza"), be64(f.lunghezza))) fail("la lunghezza non e' quella certificata");
  const cert = await Certificate.create({ certificate: unhex(f.certificato), rootKey, principal: { canisterId }, disableTimeVerification: true });
  const ns = lebDecode(new PipeArrayBuffer(lookupResultToBuffer(cert.lookup_path(["time"]))));
  console.log(`EXPORT VALIDO: ${f.lunghezza} eventi del canister ${f.canisterId} (${f.rete})`);
  console.log(`  testa ${f.testa}`);
  console.log(`  certificata dalla subnet il ${new Date(Number(ns / 1_000_000n)).toISOString()}`);
  if (f.rete !== "mainnet") console.log("  ATTENZIONE: rete locale, chiave radice presa dal file (valido solo per prove)");
} else {
  console.error("Uso: node scripts/esporta.mjs esporta --canister <id> --out <file> [--rete ic] | verifica <file>");
  process.exit(2);
}

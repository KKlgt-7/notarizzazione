#!/usr/bin/env node
// Prova di carico di Cybervault — SOLO RETE LOCALE (rifiuta qualsiasi altro host).
//
//   node scripts/carico.mjs prepara --utenti 50           genera identita' di prova (chiavi in /tmp, fuori dal repo)
//   node scripts/carico.mjs esegui [--parallelo 16]       ogni identita' registra --per-utente impronte casuali (default 100)
//   node scripts/carico.mjs misura                        dimensioni e tempi di certificato, witness, pagine
//
// Le identita' vanno autorizzate da un controllore tra "prepara" ed "esegui" (vedi istruzioni stampate).
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Actor, HttpAgent } from "@icp-sdk/core/agent";
import { Ed25519KeyIdentity } from "@icp-sdk/core/identity";
import { Principal } from "@icp-sdk/core/principal";

const HOST = process.env.ICP_HOST ?? "http://localhost:8000";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(HOST)) {
  console.error("RIFIUTATO: la prova di carico si fa solo sulla rete locale"); process.exit(1);
}
const DIR = "/tmp/cybervault-carico";
const CHIAVI = `${DIR}/chiavi.json`;
const [cmd, ...args] = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };

const idlFactory = ({ IDL }) => {
  const Ricevuta = IDL.Record({
    id: IDL.Nat, timestamp: IDL.Int, entryHash: IDL.Vec(IDL.Nat8), caller: IDL.Principal, nuova: IDL.Bool,
  });
  const EventoPubblico = IDL.Record({
    id: IDL.Nat, timestamp: IDL.Int, tipo: IDL.Variant({ registrata: IDL.Null, revocata: IDL.Null }),
    rif: IDL.Opt(IDL.Nat), impronta: IDL.Text, prevHash: IDL.Vec(IDL.Nat8), entryHash: IDL.Vec(IDL.Nat8),
  });
  return IDL.Service({
    registra_impronta: IDL.Func([IDL.Text], [IDL.Variant({ ok: Ricevuta, err: IDL.Text })], []),
    eventi_pagina: IDL.Func([IDL.Nat, IDL.Nat], [IDL.Vec(EventoPubblico)], ["query"]),
    testa_certificata: IDL.Func([], [IDL.Record({
      lunghezza: IDL.Nat, entryHash: IDL.Vec(IDL.Nat8), certificato: IDL.Opt(IDL.Vec(IDL.Nat8)), witness: IDL.Vec(IDL.Nat8),
    })], ["query"]),
    prova_evento: IDL.Func([IDL.Nat], [IDL.Opt(IDL.Record({
      evento: EventoPubblico, certificato: IDL.Opt(IDL.Vec(IDL.Nat8)), witness: IDL.Vec(IDL.Nat8),
    }))], ["query"]),
  });
};

const canisterId = Principal.fromText(opt("--canister", null) ??
  execFileSync("icp", ["canister", "status", "notarizzazione", "--id-only"], { encoding: "utf8" }).trim());
// Root key della rete locale da `icp network status`, mai scaricata dal replica. Letta una volta sola.
let chiaveLocale;
function rootKeyLocale() {
  if (chiaveLocale) return chiaveLocale;
  const trova = (o, k) => { if (o && typeof o === "object") { if (k in o) return o[k]; for (const v of Object.values(o)) { const r = trova(v, k); if (r) return r; } } return null; };
  const rk = trova(JSON.parse(execFileSync("icp", ["network", "status", "--json"], { encoding: "utf8" })), "root_key");
  if (!rk) { console.error("root key locale non trovata"); process.exit(1); }
  return (chiaveLocale = Uint8Array.from(Buffer.from(rk, "hex")));
}
const attore = async (identity) => {
  const agent = await HttpAgent.create({ host: HOST, identity, rootKey: rootKeyLocale() });
  return Actor.createActor(idlFactory, { agent, canisterId });
};
const perc = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0;

if (cmd === "prepara") {
  const n = Number(opt("--utenti", "50"));
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const semi = Array.from({ length: n }, () => randomBytes(32).toString("hex"));
  writeFileSync(CHIAVI, JSON.stringify(semi), { mode: 0o600 });
  const principal = semi.map((s) => Ed25519KeyIdentity.generate(Uint8Array.from(Buffer.from(s, "hex"))).getPrincipal().toText());
  writeFileSync(`${DIR}/principal.txt`, principal.join("\n") + "\n");
  console.log(`PREPARATO: ${n} identita' di prova, Principal in ${DIR}/principal.txt`);
} else if (cmd === "esegui") {
  const perUtente = Number(opt("--per-utente", "100"));
  const parallelo = Number(opt("--parallelo", "16"));
  const semi = JSON.parse(readFileSync(CHIAVI, "utf8"));
  const attori = await Promise.all(semi.map((s) => attore(Ed25519KeyIdentity.generate(Uint8Array.from(Buffer.from(s, "hex"))))));
  const compiti = [];
  for (let k = 0; k < perUtente; k++) for (const a of attori) compiti.push(a);
  const lat = []; const errori = {}; let ok = 0; let prossimo = 0;
  const t0 = Date.now();
  async function lavoratore() {
    while (prossimo < compiti.length) {
      const a = compiti[prossimo++];
      const t = Date.now();
      try {
        const r = await a.registra_impronta(randomBytes(32).toString("hex"));
        if ("ok" in r) { ok++; lat.push(Date.now() - t); } else errori[r.err] = (errori[r.err] ?? 0) + 1;
      } catch (e) { const m = String(e?.message ?? e).slice(0, 80); errori[m] = (errori[m] ?? 0) + 1; }
      if ((ok + Object.values(errori).reduce((x, y) => x + y, 0)) % 500 === 0) process.stdout.write(".");
    }
  }
  await Promise.all(Array.from({ length: parallelo }, lavoratore));
  const sec = (Date.now() - t0) / 1000;
  lat.sort((x, y) => x - y);
  console.log(`\nREGISTRAZIONI: ${ok} riuscite su ${compiti.length} in ${sec.toFixed(1)} s (${(ok / sec).toFixed(1)}/s, ${parallelo} in parallelo)`);
  console.log(`Latenza update: mediana ${perc(lat, 0.5)} ms, 95% ${perc(lat, 0.95)} ms, max ${lat.at(-1) ?? 0} ms`);
  for (const [m, c] of Object.entries(errori)) console.log(`Errore x${c}: ${m}`);
} else if (cmd === "misura") {
  const a = await attore(undefined);
  let t = Date.now(); const testa = await a.testa_certificata(); const tTesta = Date.now() - t;
  const n = BigInt(testa.lunghezza);
  t = Date.now(); const pag = await a.eventi_pagina(0n, 100n); const tPag = Date.now() - t;
  t = Date.now(); const p = n > 0n ? await a.prova_evento(n - 1n) : []; const tProva = Date.now() - t;
  const w = p.length ? p[0].witness.length : 0; const c = p.length && p[0].certificato.length ? p[0].certificato[0].length : 0;
  console.log(`Eventi: ${n}`);
  console.log(`testa_certificata: ${tTesta} ms, certificato ${testa.certificato[0]?.length ?? 0} byte, witness ${testa.witness.length} byte`);
  console.log(`eventi_pagina(0,100): ${tPag} ms, ${pag.length} eventi`);
  console.log(`prova_evento(${n - 1n}): ${tProva} ms, certificato ${c} byte, witness ${w} byte`);
} else {
  console.error("Uso: node scripts/carico.mjs prepara|esegui|misura [opzioni]"); process.exit(2);
}

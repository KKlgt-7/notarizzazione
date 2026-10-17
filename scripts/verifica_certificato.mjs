#!/usr/bin/env node
// Verifica che la testa della catena sia firmata dalla subnet (certified data).
// Uso: node scripts/verifica_certificato.mjs [nome_canister]
import { execFileSync } from "node:child_process";
import { Certificate, lookupResultToBuffer, uint8Equals } from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";

const CAN = process.argv[2] ?? "notarizzazione";
const icp = (...args) => execFileSync("icp", args, { encoding: "utf8" });
const fail = (m) => { console.error("CERTIFICATO NON VALIDO: " + m); process.exit(1); };

function blob(text, field) {
  const m = text.match(new RegExp(field + ' = (?:opt )?blob "((?:[^"\\\\]|\\\\.)*)"'));
  if (!m) return null;
  const s = m[1], out = [];
  const esc = { n: 10, r: 13, t: 9, "\\": 92, '"': 34, "'": 39 };
  for (let i = 0; i < s.length; ) {
    if (s[i] === "\\") {
      const n = s[i + 1];
      if (n in esc) { out.push(esc[n]); i += 2; }
      else { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 3; }
    } else { out.push(...Buffer.from(s[i], "utf8")); i += 1; }
  }
  return new Uint8Array(out);
}

function trova(obj, chiave) {
  if (obj && typeof obj === "object") {
    if (chiave in obj) return obj[chiave];
    for (const v of Object.values(obj)) { const r = trova(v, chiave); if (r) return r; }
  }
  return null;
}

const status = JSON.parse(icp("network", "status", "--json"));
const rootHex = trova(status, "root_key");
if (!rootHex) fail("root_key non trovato. Campi disponibili: " + Object.keys(status).join(", "));
const rootKey = Uint8Array.from(Buffer.from(rootHex, "hex"));

const canisterId = icp("canister", "status", CAN, "--id-only").trim();
const out = icp("canister", "call", CAN, "testa_certificata", "()", "--query", "--identity", "anonymous");
const certificate = blob(out, "certificato");
const testa = blob(out, "entryHash");
if (!certificate) fail("nessun certificato (la chiamata deve essere una query)");

const principal = Principal.fromText(canisterId);
const cert = await Certificate.create({ certificate, rootKey, principal: { canisterId: principal } });
const certificata = lookupResultToBuffer(
  cert.lookup_path(["canister", principal.toUint8Array(), "certified_data"]),
);
if (!certificata || !uint8Equals(certificata, testa)) fail("la testa non corrisponde ai dati certificati");
console.log("CERTIFICATO OK: testa " + Buffer.from(testa).toString("hex") + " firmata dalla subnet (canister " + canisterId + ")");

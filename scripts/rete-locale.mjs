// Root key della rete locale: unico punto che la legge, da `icp network status --json`.
// Mai scaricata dal replica (niente fetchRootKey / shouldFetchRootKey). Solo rete locale: per mainnet
// gli script usano la chiave radice integrata nell'agent.
// Usato da verifica.mjs, esporta.mjs, carico.mjs, test_demo.mjs.
import { execFileSync } from "node:child_process";

// Cerca `chiave` a qualunque profondita' (il JSON di icp-cli puo' annidarla).
function trova(obj, chiave) {
  if (obj && typeof obj === "object") {
    if (chiave in obj) return obj[chiave];
    for (const v of Object.values(obj)) { const r = trova(v, chiave); if (r) return r; }
  }
  return null;
}

// cwd: cartella del progetto da cui lanciare icp (default: quella corrente).
export function rootKeyLocale({ cwd } = {}) {
  const stato = JSON.parse(execFileSync("icp", ["network", "status", "--json"], { cwd, encoding: "utf8" }));
  const rk = trova(stato, "root_key");
  if (typeof rk !== "string" || !/^([0-9a-f]{2})+$/i.test(rk)) throw new Error("root key locale non trovata (rete locale attiva?)");
  return Uint8Array.from(Buffer.from(rk, "hex"));
}

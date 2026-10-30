#!/usr/bin/env node
// Build della demo web (lanciata da `icp deploy demo` tramite `npm run demo:build`).
// SOLO rete locale: si rifiuta se l'ambiente di icp-cli non e' `local`.
// L'ID del registro demo viene da demo/.locale/registro.txt (scritto da demo/avvia.sh).
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const fail = (m) => { console.error("demo: " + m); process.exit(1); };
const amb = process.env.ICP_CLI_ENVIRONMENT;
if (amb !== "local") fail(`solo rete locale (ambiente ${amb ?? "non indicato"} rifiutato)`);

const DEMO = dirname(fileURLToPath(import.meta.url));
const DIST = join(DEMO, "dist");
const MODULI = join(DEMO, "..", "node_modules");
const REG = join(DEMO, ".locale", "registro.txt");
if (!existsSync(REG)) fail("manca demo/.locale/registro.txt: crea prima il registro demo con bash demo/avvia.sh");
const registro = readFileSync(REG, "utf8").trim();
if (!/^[a-z0-9]{5}(-[a-z0-9]{1,5})+$/.test(registro)) fail("ID del registro demo non valido in demo/.locale/registro.txt");

const { build } = await import("esbuild");
mkdirSync(join(DIST, "fonti"), { recursive: true });
await build({
  entryPoints: [join(DEMO, "src", "app.js")],
  outfile: join(DIST, "app.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
  logLevel: "warning",
  define: { __REGISTRO_ID__: JSON.stringify(registro) },
});
// _headers per sito-demo (static-site); .ic-assets.json5 per il vecchio `demo` (static-site salta i dotfile).
for (const f of ["index.html", "stile.css", "tema.js", "_headers", ".ic-assets.json5"]) copyFileSync(join(DEMO, "public", f), join(DIST, f));
for (const [pacchetto, file] of [
  ["ibm-plex-sans", "ibm-plex-sans-latin-400-normal.woff2"],
  ["ibm-plex-sans", "ibm-plex-sans-latin-600-normal.woff2"],
  ["ibm-plex-mono", "ibm-plex-mono-latin-400-normal.woff2"],
  ["ibm-plex-mono", "ibm-plex-mono-latin-500-normal.woff2"],
]) copyFileSync(join(MODULI, "@fontsource", pacchetto, "files", file), join(DIST, "fonti", file));
console.log(`demo: build in demo/dist (registro ${registro})`);

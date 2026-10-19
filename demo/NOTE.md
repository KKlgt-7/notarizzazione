# Demo web: note di lavoro (fermato il 2026-10-19)

Branch `demo-dashboard`, creato da `main` @ 852e3f5 (= origin/main, v0.12.0). Nessun push.

## ATTENZIONE: icp.yaml su questo branch e' in stato NON valido

`icp project show` fallisce:
`recipe '@dfinity/asset-canister@v2.3.0' did not render into a valid build/sync manifest`,
`build.steps: invalid type: sequence, expected a string`.
Finche' non e' corretto, i comandi `icp` che caricano il progetto (deploy, build, status per nome)
su questo branch falliscono. Per notarizzazione e impresa.sh lavorare da `main`.

## Piano approvato da Marco
- Frontend servito da un asset canister locale (recipe `@dfinity/asset-canister`), nessun server Node o proxy.
  esbuild solo per il bundle. L'agent `@icp-sdk/core` parla direttamente con `notarizzazione`.
  ID del backend e root key si leggono dal cookie `ic_env` (`safeGetCanisterEnv`, `PUBLIC_CANISTER_ID:notarizzazione`,
  `IC_ROOT_KEY`); niente `shouldFetchRootKey`.
- Nessuna modifica al canister Motoko (main.mo, migrazioni, tipi stabili, Candid). Hash di notarizzazione da
  riverificare alla fine: 2b40bcd7c6eb07db51855c55615431ef3b071481623866763695415397ba4b15.
  Se sembra servire un cambio al canister: fermarsi e dirlo a Marco.
- `demo` solo in locale:
  - blocco nella build se `ICP_CLI_ENVIRONMENT` != local;
  - se icp.yaml lo permette, ambiente `ic` limitato a `notarizzazione`.
- Controller dell'asset canister: identita' dedicata `demo-locale` (in chiaro, solo locale, cicli finti da
  `anonymous`), mai cybervault-prod, mai mainnet: da dichiarare nel README della demo.
- Per notarizzazione usare SEMPRE `icp deploy notarizzazione` (con il nome), mai `icp deploy` senza nome:
  da scrivere nel README e nel runbook. La demo si pubblica solo con `icp deploy demo`.
- CSP in `.ic-assets.json5` (in demo/public, copiato in dist):
  - `security_policy: "standard"`, `allow_raw_access: false`;
  - `default-src 'self'`, `script-src 'self'`;
  - `connect-src` solo verso la rete locale.

  Da verificare nel browser: origine esatta della pagina (`*.localhost:8000`) e se la verifica delle firme
  richiede `wasm-unsafe-eval`.
- Identita' del browser: Ed25519 generata nella pagina, salvata nel localStorage, chiamata nell'interfaccia
  "identita' di prova (solo locale)". Marco ne autorizza il principal con cybervault-prod da un altro terminale.
- Il file non esce mai dal browser: SHA-256 a blocchi con `@noble/hashes` (versione fissa), solo l'impronta va in rete.
- Testi in italiano, niente "blockchain" ne' "canister". Sul valore legale solo il testo gia' presente nel README.
- package-lock.json committato, versioni fisse (esbuild, @noble/hashes).

### Schermate
1. Verifica (nessuna autorizzazione necessaria):
   - documento + ricevuta; impronta = SHA-256(salt || documento), formato NTC1 di notarizza.py;
   - `verifica_impronta` (id ed entryHash uguali alla ricevuta);
   - `prova_evento` + `verifyCertification` come `verifica.mjs --evento N --archivio`: hash NT1 ricalcolato,
     firma, witness `["eventi", be64(id)]`; modalita' archivio, cioe' riporta la data del certificato e non rifiuta
     per freschezza;
   - esito: data e ora attestate, stato attiva/revocata.
2. Registro: totale documenti, stato certificazione, ultimi 10 eventi, pulsante "Verifica completa"
   (catena NT1 + testa e lunghezza certificate, come verifica.mjs).
3. Registra:
   - controlla `sono_autorizzato`, crea il salt (32 byte), calcola l'impronta, chiama `registra_impronta`;
   - fa scaricare `<file>.ricevuta.json` con i campi di notarizza.py (`canister` = ID);
   - avviso chiaro: la ricevuta contiene il segreto (salt), va conservata insieme al documento e non condivisa.

### File previsti
```
icp.yaml                     + canister "demo" (+ ambiente ic limitato, se supportato)
demo/public/index.html, stile.css, .ic-assets.json5
demo/src/app.js, rete.js, impronta.js, verifica.js
demo/README.md               avvio, identita' demo-locale, solo locale, "icp deploy notarizzazione" con il nome
scripts/test_demo.mjs        impronta = notarizza.py; verifica.js = verifica.mjs (senza browser)
package.json                 script demo:build; esbuild e @noble/hashes a versione fissa
.gitignore                   demo/dist/
```

### Verifiche finali richieste
- test_demo.mjs verde;
- test.sh non peggiorato (38/38);
- `build_verificabile.sh --solo-hash` = 2b40bcd7...4b15.

## Fatti verificati (documentazione ufficiale)
- Recipe `@dfinity/asset-canister`, ultima release v2.3.0 (30 luglio).
  Campi: `dir` (obbligatorio), `build` (array, predefinito []), `version` (versione dell'SDK da cui scaricare
  il Wasm dell'asset canister, es. 0.30.2; predefinita `latest`), `metadata`.
- Gli script di build ricevono `ICP_CLI_ENVIRONMENT` (local/ic/...). I sync ricevono anche `ICP_CLI_NETWORK`.
- `icp deploy` inserisce `PUBLIC_CANISTER_ID:<nome>` solo nei canister che vengono deployati.
  L'asset canister li espone nel cookie `ic_env` insieme a `IC_ROOT_KEY`.
- `environments` in icp.yaml ha il campo `canisters` (predefinito: tutti). Non e' documentato se l'ambiente
  implicito `ic` si possa ridefinire.
- `@icp-sdk/core` 6.1.1 installato ha `agent/canister-env`.

## Da dove ripartire
1. Correggere la sezione `build` della recipe. Leggere prima il template ufficiale:
   https://raw.githubusercontent.com/dfinity/icp-cli-recipes/asset-canister-v2.3.0/recipes/asset-canister/recipe.hbs
   (lettura interrotta), per capire perche' `build.steps` riceve una lista dove si aspetta una stringa.
   Ipotesi da verificare, non provata: un elemento di `build` reso dal template come stringa YAML annidata
   (forse per le virgolette del comando `sh -c '...'`).
2. Aggiungere `version:` fissa dell'asset canister: una release dell'SDK di almeno 2 settimane fa, da prendere
   dalle release ufficiali (non ancora scelta).
3. Controllare la configurazione risultante con `icp project show` e `icp environment list`, che leggono soltanto:
   - che `demo` sia escluso dall'ambiente `ic` (se la ridefinizione di `ic` non e' accettata, togliere
     `environments` e tenere solo il blocco nella build);
   - che `git diff main -- icp.yaml` lasci identica la parte di `notarizzazione`.
4. `icp build demo -e ic` (compila soltanto, non contatta la rete): deve fallire con "demo: solo rete locale".
5. Poi il codice: demo/src, demo/public, test_demo.mjs, README della demo, runbook.

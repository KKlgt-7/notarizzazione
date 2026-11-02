# Demo web per i consulenti NIS2 (SOLO rete locale)

Branch `demo-dashboard`. Demo reale: impronte SHA-256 vere, registrazioni vere in un registro Cybervault,
verifica vera della firma della rete (certified data) nel browser. Nessun dato finto.

## Avvio da zero

Prerequisiti: `icp` 1.7.0, `mops`, `ic-wasm`, Node 22, `npm install` gia' fatto nella radice.

1. Una volta sola, l'identita' della demo (in chiaro, SOLO locale, mai su mainnet):

       icp identity new demo-locale --storage plaintext

2. Avvio (rete locale, registro demo, interfaccia):

       bash demo/avvia.sh

   Lo script controlla prima l'ora di sistema (intestazione `Date` di server HTTPS): con uno scarto oltre
   120 s si ferma, perche' la rete locale prende l'ora da li' e le evidenze avrebbero la data sbagliata
   (sotto WSL l'orologio puo' restare indietro dopo una sospensione). Se nessun riferimento risponde, avvisa e
   prosegue. Poi avvia la rete locale se serve, ricompila il Wasm verificato del registro (stesso hash di
   `notarizzazione`), crea il registro demo se manca (o se la rete e' stata riavviata), controlla che esegua
   quel Wasm e pubblica l'interfaccia con `icp deploy sito-demo` (canister static-site). Alla fine stampa
   l'indirizzo con il nome, `http://sito-demo.local.localhost:8000/`, e l'ID del canister. Usa sempre
   l'indirizzo con il nome: se la rete ricrea il canister con un altro ID, l'origine non cambia (conta per
   il principal di Internet Identity, che dipende dall'origine).

3. Apri `http://sito-demo.local.localhost:8000/` e premi "Accedi con Internet Identity" (si apre `id.ai`, l'II di
   mainnet, anche in locale). In alto compare il principal II di questa origine: abilitalo a registrare con

       icp canister call <id-registro> autorizza '(principal "<principal>")' -n local --identity demo-locale

   e premi "Ricontrolla". Per verificare non serve alcuna abilitazione.
   Per non ripeterlo a ogni avvio, scrivi il principal (uno per riga) in `demo/.locale/autorizzati.txt`:
   `avvia.sh` lo riabilita sul registro, anche quando il registro e' stato ricreato.

4. Test senza browser:

       node scripts/test_demo.mjs --offline       # nessuna rete
       P=$(node scripts/test_demo.mjs prepara)    # nuova identita' di test in /tmp/cybervault-demo
       icp canister call "$(cat demo/.locale/registro.txt)" autorizza "(principal \"$P\")" -n local --identity demo-locale
       node scripts/test_demo.mjs

   Gli stessi controlli sono in fondo a `scripts/test.sh` (che pero' chiede anche la password di cybervault-prod
   per i controlli del registro di progetto).

Dopo un riavvio del PC la rete locale perde i canister: si rilancia `bash demo/avvia.sh`, che crea un nuovo
registro demo; il fascicolo e le ricevute vecchie del browser non sono piu' verificabili (altro registro).

## Regole

- Solo rete locale: `demo/build.mjs` si rifiuta se `ICP_CLI_ENVIRONMENT` non e' `local`; l'ambiente `ic`
  di icp.yaml contiene solo `notarizzazione`; `avvia.sh` e `test_demo.mjs` rifiutano host diversi da localhost.
- Mai cybervault-prod per la demo. Ogni comando `icp` della demo indica `--identity demo-locale`.
- `notarizzazione` si pubblica solo con il nome (`icp deploy notarizzazione`), mai `icp deploy` senza nome.
- Registro demo SEPARATO dal registro di produzione: canister staccato dal progetto, controller solo
  `demo-locale`, ID in `demo/.locale/registro.txt` (escluso da git). Codice del canister invariato: e' lo stesso
  Wasm (`2b40bcd7…4b15` per la 0.12.0), ricostruito da `build_verificabile.sh` e confrontato con il module hash.
- Nel registro va SOLO l'impronta. Nomi e codici dei clienti, aree, misure e nomi dei file restano nel browser
  (localStorage) e nei file esportati.

## Come funziona

- Impronta NTC1, la stessa di `scripts/notarizza.py`: C = SHA-256(sale di 32 byte || file), calcolata nel browser
  con Web Crypto. Il file non viene mai inviato. Web Crypto non lavora a blocchi: limite di 50 MB per file.
- Registrazione: `registra_impronta`. Il browser scarica `<file>.ricevuta.json` (stessi campi di notarizza.py,
  `canister` = ID del registro demo) e salva l'evidenza nel fascicolo locale. Il sale e' nella ricevuta e nel
  fascicolo del browser: e' un segreto.
- Verifica dal vivo (stessa logica di `verifica.mjs --evento N`): ricalcolo dell'impronta con il sale,
  `prova_evento(id)`, hash NT1 ricalcolato, firma della rete verificata con `@dfinity/certificate-verification`
  (root key dal cookie `ic_env`) e freschezza entro 5 minuti dall'ora del PC (`FRESCHEZZA_MS`: una risposta
  vecchia o un orologio sbagliato danno "Verifica non superata"), witness `["eventi", be64(id)]`, poi
  `verifica_impronta`. Esiti: "Verifica
  superata", "Manomesso" (ricevuta coerente con l'evento ma file diverso: impronta registrata e impronta del
  file a confronto), "Questa ricevuta non appartiene al registro attuale" (all'evento della ricevuta il
  registro ha un'altra impronta o un altro hash: registro ricreato con lo stesso ID dopo un riavvio della rete
  locale), "Verifica non superata".
- Catena: `evento(id-1)` e `evento(id+1)`, collegamenti `prevHash` e hash NT1 ricalcolati.
- Fascicolo: CSV per l'audit senza sali (una riga per evidenza, verificabile con
  `node scripts/verifica.mjs --canister <id> --evento N`); JSON di conservazione con ricevute (sali) e prova di
  ogni evento, riverificabile offline (`verificaFascicolo` in `demo/src/fascicolo.js`). Solo questa verifica usa
  la modalita' archivio (certificati vecchi accettati, se ne riporta la data). In locale la root key viene dal
  file stesso, quindi NON e' una prova indipendente: lo dicono il campo `avvisoVerifica` del JSON, la sezione
  Esporta dell'interfaccia e il valore `avviso` restituito da `verificaFascicolo`.
- Tipo di documento (riferimento: FAQ ACN ODA.8–ODA.12): "strategico" (con data di approvazione) o "tecnico od
  operativo". Tipo e data restano nel browser, nella ricevuta (`tipo_documento`, `approvato_il`) e negli export,
  mai nel registro.
- Versioni: stesso cliente, stessa misura e stesso nome di file (maiuscole indifferenti) = nuova versione
  (v1, v2, …, in ordine di registrazione). Il fascicolo mostra l'ultima versione e la cronologia. Nella ricevuta:
  `versione_documento`. I campi facoltativi della ricevuta compaiono solo se indicati: `notarizza.py` li ignora.
  CSV: colonne `tipo_documento,approvato_il,versione_documento` in coda.
- Responsabile (ruolo o nome, facoltativo, max 80 caratteri; l'interfaccia suggerisce un ruolo, es. "Responsabile
  IT, DPO") e prossimo riesame (obbligatorio, proposto a oggi + 12 mesi, non nel passato). Un nome di persona e'
  un dato personale: il responsabile resta nel browser, nella ricevuta (`responsabile`,
  `prossimo_riesame`, in coda dopo `versione_documento`, solo se indicati) e negli export, mai nel registro: al
  registro va solo l'impronta (`registraEvidenza` in `demo/src/fascicolo.js`, controllato da `test_demo.mjs`).
  Misure: "Riesame scaduto" (data prima di oggi) e "Riesame entro 30 giorni" (da oggi a oggi + 30), con i
  conteggi accanto ai gap; conta solo l'ultima versione di ogni documento. Le evidenze precedenti senza data
  risultano "Riesame non indicato" e non sono contate. La data non si modifica dopo la registrazione (la ricevuta
  e' gia' scaricata): si registra una nuova versione. CSV: colonne `responsabile,prossimo_riesame` in coda;
  JSON: `responsabile`, `prossimoRiesame` (null se assenti).
- Tema chiaro/scuro: segue il sistema; la scelta del pulsante resta in `localStorage` (`cybervault-demo:tema`),
  applicata da `public/tema.js` prima del disegno (la CSP vieta gli script inline). Contrasti >= 4,5:1 controllati
  da `test_demo.mjs`.
- "Azzera demo" (piè di pagina): cancella solo `cybervault-demo:fascicolo`; sessione Internet Identity e tema restano.
- Accesso: Internet Identity con `@icp-sdk/auth` 11.0.0 (`demo/src/identita.js`): `new AuthClient` senza
  `identityProvider`, cioè `https://id.ai/authorize` e il canister II di mainnet `rdmx6-jaaaa-aaaaa-aaadq-cai`; la
  rete locale (icp-cli >= 0.2.4) accetta le deleghe di id.ai, quindi niente `ii: true` in icp.yaml.
  Unica opzione: `agentOptions: { host: "https://icp-api.io" }`, l'host di mainnet dell'agent. Serve perche' le
  chiamate di creazione e revoca della delega (`/api/v4/canister/rdmx6-…/call`) vanno al canister II di mainnet:
  senza host l'agent, su una pagina `*.localhost`, le mandava a `http://localhost:8000`, dove rdmx6 non esiste
  (404) e che la CSP bloccava. Root key per quelle chiamate: quella di mainnet integrata nell'agent (nessun fetch).
  Per lo stesso motivo `connect-src` in `_headers` e' `'self' https://icp-api.io`: `'self'` per il registro locale
  (le chiamate al registro restano su `location.origin`), `https://icp-api.io` solo per la delega di II. Il
  controllo in `test_demo.mjs` accetta solo questa differenza dalla CSP del vecchio canister.
  Senza accesso il registro si chiama in modo anonimo (verifiche ed esportazioni);
  per registrare serve l'accesso e l'abilitazione (`autorizza`). Credenziali in IndexedDB, stato della sessione in
  `localStorage` (`ic-session-state`): nessuna chiave privata nel `localStorage`. La vecchia chiave di prova
  (`cybervault-demo:identita-prova`) viene cancellata all'avvio. Gli errori di accesso e di collegamento sono
  anche nella console del browser, con il testo originale.
  Provato nel browser (rete locale): accesso con id.ai, `autorizza` del principal II, registrazione, "Verifica
  superata", sessione mantenuta dopo il ricaricamento, "Esci" e verifica senza accesso, console senza errori.
- Metodi del canister usati: `registra_impronta`, `sono_autorizzato`, `verifica_impronta`, `prova_evento`,
  `evento`, `totale_documenti`; `autorizza` / `revoca_autorizzazione` solo da terminale.

File: `demo/src/` (impronta, verifica, rete, identita, fascicolo, app), `demo/public/` (pagina, stile, header e
CSP in `_headers`; `.ic-assets.json5` solo per il vecchio canister `demo`), `demo/build.mjs` (esbuild, font IBM
Plex inclusi), `demo/avvia.sh`, `scripts/test_demo.mjs`.

## Verso la rete pubblica (NON fatto)

- Canister di demo separati anche li': un registro demo e un canister static-site dedicati, mai il registro di
  produzione, con un controller dedicato alla demo (non cybervault-prod).
- Accesso: Internet Identity fatto (in locale con l'II di mainnet, delega via `https://icp-api.io`); resta
  l'elenco dei principal ammessi con `autorizza`, gestito dal controller.
- Limiti gia' nel canister: 100 nuove registrazioni ogni 24 ore per principal, 1000 per principal, 50000 in
  totale. Non esistono un tetto giornaliero globale ne' limiti configurabili: richiederebbero una modifica di
  `src/main.mo` (da decidere a parte).
- Da cambiare per la rete pubblica: root key integrata nella libreria (non dal file nel fascicolo JSON),
  `connect-src` della CSP (oggi `'self' https://icp-api.io`), `host` dell'agent del registro (oggi `location.origin`: senza, su `*.localhost` l'agent chiama
  `http://localhost:8000`, bloccato dalla CSP; `icp.net` non e' tra gli host che riconosce), blocco "solo locale"
  della build, hash dei contenuti con `state_hash` (vedi skill static-site).

## Stima dei costi (da rimisurare sulla subnet scelta)

- Registrazione: circa 16,7 M cicli ciascuna, dalla prova di carico locale della 0.12.0 (CHANGELOG), quindi
  circa 16,7 G cicli = 0,017 T cicli per 1000 registrazioni. Le verifiche sono query: oggi non costano cicli.
- A parte: creazione dei due canister, riserva per la freezing threshold, memoria. La memoria del registro e'
  dominata dall'heap: la prova della 0.12.0 riporta 192 MiB per 5.000 eventi, snapshot incluso, cioe' al massimo
  circa 19 KiB per evento (valore da rimisurare senza snapshot).
- Il costo per istruzione e per byte cresce con il numero di nodi della subnet: la stima va rifatta sulla
  subnet europea prima di pubblicare. 1 T cicli = 1 XDR.

## Note tecniche

- Interfaccia su `sito-demo`, recipe `@dfinity/static-site@v0.4.1` (canister certified-assets: ogni risposta
  certificata). Versione scelta dalla pagina delle release di dfinity/icp-cli-recipes: v0.4.0 (skill), v0.4.1
  (7 ottobre), v0.4.2 (29 ottobre, troppo recente). Tra patch della serie 0.4 si aggiorna con un upgrade normale.
  Header e CSP in `demo/public/_headers` (copiato in `dist` da `build.mjs`): gli stessi del vecchio canister,
  compresi quelli che aggiungeva `security_policy: "hardened"`, perche' static-site non ne aggiunge nessuno.
  Niente `_redirects`: c'e' una sola pagina. La build gira in `presync`, dove icp-cli imposta `ICP_CLI_ENVIRONMENT`.
- Vecchio asset canister `demo`: resta in icp.yaml e sulla rete attuale ma `avvia.sh` non lo pubblica piu'.
  Mai `--mode reinstall` per trasformarlo in static-site (canister diversi): si usa il nuovo `sito-demo`.
- icp.yaml (vecchio `demo`): la recipe `@dfinity/asset-canister@v2.3.0` inserisce i comandi di `build` nello YAML senza
  virgolette (`- {{ this }}`): comandi con `: `, `{`, virgolette o `>` rompono il manifest
  (`build.steps: invalid type`). Per questo in `build` c'e' solo `npm run demo:build` e il blocco "solo locale"
  sta in `demo/build.mjs`.
- Asset canister: `version: 0.32.0` (release SDK del 22 aprile 2026). La recipe non passa uno sha256 per il Wasm
  scaricato (`sha256: null` in `icp project show`).

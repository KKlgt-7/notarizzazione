# Changelog

## 0.11.1

### Aggiunto
- `scripts/esporta.mjs`: esportazione del registro di un canister (catena NT1 completa + certificato della subnet sulla testa con witness) e **verifica offline**, valida anche dopo l'eliminazione del canister. Su mainnet la verifica usa sempre la chiave radice IC integrata nella libreria, mai quella del file.
- `impresa.sh aggiorna`: upgrade di tutte le imprese della rete, una alla volta, con snapshot prima, controllo dell'hash e della catena dopo; si ferma al primo problema indicando lo snapshot da ripristinare.
- `impresa.sh chiudi`: esporta e verifica le prove, chiede conferma riscrivendo l'etichetta, poi ferma ed elimina il canister (cancellazione reale) e segna l'impresa come chiusa nel registro privato.

### Verificato (rete locale)
- Chiusura di un'impresa di prova: esportazione valida prima e dopo l'eliminazione; verifica online fallita dopo l'eliminazione (atteso); cicli residui (1,405 T) restituiti al controller da `icp canister delete`.

### Note
- Codice del canister invariato: hash del Wasm uguale alla 0.10.0.

## 0.11.0

### Aggiunto
- `scripts/impresa.sh`: fabbrica (versione script) di un canister per ogni impresa cliente. `crea` ricompila il Wasm verificato, crea un canister staccato dal progetto con SOLO `cybervault-prod` come controller e freezing threshold di 90 giorni gia' alla nascita, installa esattamente il file verificato e lo annota nel registro privato `~/cybervault-registro/imprese.tsv` (fuori dal repository, mai on-chain). Supporta `--rete ic` e `--subnet` (subnet europea); `icp-cli` 1.7.0 offre anche `--engine` per i cloud engine.
- `build_verificabile.sh --salva FILE`: salva il Wasm esatto di cui e' stato calcolato l'hash.

### Verificato (rete locale)
- Due imprese di prova: utente autorizzato solo in A rifiutato in B; catene e radici separate; BUILD VERIFICATA e SALUTE OK per entrambi i canister.

### Note
- Codice del canister invariato: hash del Wasm uguale alla 0.10.0.
- Il nome dell'impresa non va on-chain: l'ID del canister e' uno pseudonimo, la corrispondenza resta privata.

## 0.10.0

### Cambiato
- `calcolaHash` a basso consumo di memoria: i byte della formula NT1 vengono scritti a pezzi nello SHA-256 incrementale di mo:sha2 e i numeri convertiti in cifre con aritmetica a 64 bit (`Int.toText` su un timestamp in nanosecondi allocava ~11 KB). Formula NT1 identica: verificata su 3.005 casi e su una catena reale di 6.002 eventi (5.000 creati con la v0.9.2, 1.002 con la v0.10.0).
- Nessuna migrazione; interfaccia Candid identica.

### Aggiunto
- `scripts/carico.mjs`: prova di carico solo locale (identita' di prova con chiavi in /tmp).

### Misure (rete locale)
- Memoria temporanea per registrazione: da 40 KB a 27 KB (-33%). Dati vivi: ~3,5 KB per evento.
- 5.000 registrazioni: 0 errori, ~16,6 milioni di cicli per registrazione; prova di un singolo documento ~1,6 KB (certificato 1.169 byte + witness 396 byte); verifica completa di 5.000 eventi in 2 s.

### Hash del Wasm (moc 2.0.0, recipe @dfinity/motoko@v5.0.0)
- `210ff7c71146823e2761ccff96428ab0f80e63af286bc19d29960b920f395469`

## 0.9.2

### Cambiato
- `src/main.mo`: zero avvisi del compilatore. Sostituite le funzioni deprecate di mo:core (`Blob.fromArray`, `Nat64.fromNat`, `Nat8.fromNat`, `.vals()`) e adottata la notazione a punto di Motoko 2; rimosso il `persistent` ridondante (in moc 2 ogni actor e' persistente).
- Nessun cambiamento di comportamento: interfaccia Candid e firma dello stato stabile identiche alla 0.9.1, nessuna migrazione; `be64` verificato byte per byte (stesso albero certificato).
- Restano volutamente gli avvisi in `src/certificazione/` (output dello script di porting) e nella migrazione `20261018_120000` (mai modificabile).

### Hash del Wasm (moc 2.0.0, recipe @dfinity/motoko@v5.0.0)
- `404141f26b7457045e6f03d32d25b6b85222cb401c97765f3bc2256dc8da7906`

## 0.9.1

### Aggiunto
- `scripts/cicli.py`: controllo di salute del canister (cicli, consumo a riposo, autonomia prima del congelamento, freezing threshold, visibilita' di log/snapshot/stato, numero di controller). AVVISO sotto 180 giorni, RICARICA ORA sotto 90; codice di uscita 1 se serve intervenire.
- Nessuna modifica al canister: hash del Wasm invariato.

## 0.9.0

### Aggiunto
- `scripts/build_verificabile.sh`: ricostruisce il Wasm con gli stessi passi della recipe `@dfinity/motoko@v5.0.0` (mops build + metadati `moc:version` e `template:type`), controlla gli endpoint con `ic-wasm check-endpoints` e confronta lo SHA-256 con il module hash del canister.
- `src/endpoint_nascosti.txt`: elenco esplicito degli endpoint di sistema e del runtime Motoko esclusi dall'interfaccia Candid.
- `test.sh`: 35 controlli.

### Hash del Wasm (moc 2.0.0, recipe @dfinity/motoko@v5.0.0)
- `59433cfbbc6e9f0f87882ef0ee8eec19d447b84a8a7012d818a0f7cb94f193ef`
- Codice del canister invariato rispetto alla 0.8.0: stesso hash.
- Verificato: due build consecutive identiche; build da copia pulita del tag in altra cartella identica.

## 0.8.0

### Aggiunto
- Albero certificato (CertTree): ogni evento e' in `["eventi", be64(id)]`, con `["testa"]` e `["lunghezza"]`; la radice e' il certified data del canister.
- `prova_evento(id)` (query): evento + certificato + witness, verificabile senza scaricare la catena.
- `certifica_lotto(max)` (solo controllori) e `stato_certificazione()`: backfill a lotti degli eventi precedenti.
- `verifica.mjs`: verifica con `@dfinity/certificate-verification` 4 (firma BLS, freschezza 5 min, witness); `--evento N` per la prova del singolo evento, `--archivio` per prove conservate; 'Unknown' trattato come errore.
- `src/certificazione/`: porting a mo:core di `ic-certification` (Apache-2.0), generato da `scripts/porta_certificazione.py` a partire dal commit 443a340.
- Seconda migrazione `20261019_090000`: campi `certStore` e `certificatiFino`.
- `test.sh`: 34 controlli.

### Cambiato
- Il certified data e' ora la radice dell'albero, non piu' la testa: `testa_certificata` restituisce anche il `witness`.

### Rimosso
- `scripts/verifica_certificato.mjs` (sostituito da `verifica.mjs`).

### Procedura di upgrade
- snapshot -> deploy -> `certifica_lotto` finche' `completo = true` -> verifica.

## 0.7.0

### Aggiunto
- `scripts/verifica.mjs`: verificatore completo con la libreria ufficiale DFINITY `@icp-sdk/core`. Scarica gli eventi via query paginate, ricalcola la catena NT1 e verifica la firma della subnet sulla testa (certified data). Funziona in locale e su mainnet (`--rete ic`).
- `test.sh`: 31 controlli; il verificatore JS confrontato con quello Python.

### Note
- Nessuna modifica al canister: stessa interfaccia, nessuna migrazione.
- Gli script Python restano come verifica incrociata.

## 0.6.0
- Migrazioni mops: campi stabili dichiarati solo con il tipo, valori iniziali da
  src/migrations/20261018_120000.mo; costanti transient.
- Regola: un file di migrazione applicato non si modifica mai; ogni cambio di
  struttura dei dati va in un nuovo file.

## 0.5.1
- Query eventi_pagina(da, quanti): eventi pubblici a pagine (max 100).
- verifica_catena.py e pacchetto_prova.py scaricano la catena a pagine.

## 0.5.0
- Lista di autorizzati: solo i Principal abilitati da un controllore possono registrare
  (autorizza, revoca_autorizzazione, sono_autorizzato). Chiude il rischio di riempimento
  del registro con Principal creati a volonta'.
- Duplicato di un altro utente: errore invece di una ricevuta.
- Test: 30 controlli.

## 0.4.1
- scripts/pacchetto_prova.py: pacchetto di prova esportabile.

## 0.4.0
- Registro append-only a catena di hash (formula NT1), ricalcolabile da terzi.
- Revoca come nuovo evento; un'impronta revocata non puo' essere registrata di nuovo.
- cancella_autore: rimuove il collegamento con il Principal senza rompere la catena.
- Verifica pubblica senza Principal; tetti 1000 per Principal e 50000 globali.
- Testa della catena certificata dalla subnet (CertifiedData) e verificabile con @icp-sdk/core.
- scripts/notarizza.py: commitment salato lato client e ricevuta locale.
- scripts/verifica_catena.py e scripts/verifica_certificato.mjs: verifiche indipendenti.
- Test aggiornati: 25 controlli.
- Rimosso cancella_impronta (sostituito da revoca e cancella_autore).

## 0.3.0
- cancella_impronta (solo proprietario); test ripetibili; README e changelog.

## 0.2
- Validazione SHA-256, limite 100/24h per Principal, totale_documenti, versione.

## 0.1
- Prima versione: registra_impronta, verifica_impronta.

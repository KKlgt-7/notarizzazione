# Cybervault / Notarizzazione

Registro di notarizzazione su Internet Computer (Motoko). Registra l'impronta
crittografica (commitment) di un documento e la data e l'ora attestate dalla rete.
Il documento non lascia mai il tuo computer: on-chain non viene scritto alcun
contenuto del documento.

Versione 0.12.0 - prototipo per revisione. NON pronto per uso critico in produzione.

## Come funziona

1. Sul tuo computer `scripts/notarizza.py` calcola C = SHA-256(salt || documento),
   con un salt casuale di 32 byte, e salva una ricevuta locale con il salt.
2. Il canister registra C in un registro append-only a catena di hash (formula NT1).
3. La testa della catena e' certificata dalla subnet (certified data).
4. Chiunque abbia documento e ricevuta puo' ricalcolare C e verificare la registrazione.

Formula NT1 (documentata per verifiche indipendenti):
SHA-256( prevHash || utf8("NT1|" id "|" timestamp "|" tipo "|" rif "|" impronta) ),
tipo R = registrata, V = revocata, rif "-" se assente.
Il Principal del registrante NON fa parte della catena.
Implementazione: `src/NT1.mo`.

## API del canister

| Funzione | Tipo | Descrizione |
|---|---|---|
| registra_impronta(hash) | update | Registra un commitment (64 caratteri esadecimali). Solo Principal autorizzati; anonimi rifiutati. Se l'impronta e' gia' di un altro utente: errore, nessuna ricevuta. 100 nuove registrazioni/24h e 1000 in totale per Principal; 50000 in totale. |
| revoca_impronta(hash) | update | Solo il registrante. Aggiunge un evento di revoca; l'impronta resta e non puo' essere registrata di nuovo. |
| cancella_autore(hash) | update | Solo il registrante. Rimuove il collegamento con il Principal; impronta, data e catena restano intatte. |
| autorizza(p) / revoca_autorizzazione(p) | update | Solo i controllori del canister: abilitano o disabilitano chi puo' registrare. |
| sono_autorizzato() | query | Dice al chiamante se e' autorizzato a registrare. |
| verifica_impronta(hash) | query | id, data, stato (attiva/revocata), entryHash. Nessun Principal. |
| evento(id) | query | Dati pubblici di un evento della catena. |
| testa_catena() / testa_certificata() | query | Testa della catena; la seconda include il certificato della subnet (chiamarla come query). |
| totale_documenti() | query | Numero di impronte registrate. |

## Strumenti

    python3 scripts/notarizza.py registra <file>     # crea <file>.ricevuta.json
    python3 scripts/notarizza.py verifica <file>     # ricalcola e verifica sul canister
    python3 scripts/verifica_catena.py               # ricalcola tutta la catena
    node scripts/verifica_certificato.mjs            # verifica la firma della subnet sulla testa
    ./scripts/test.sh                                # 38 controlli (chiede la password di cybervault-prod per autorizzare le identita' di test)
    bash scripts/test_equivalenza.sh                 # solo locale: radice, witness e NT1 identici alla v0.11.1, allocazione per voce
    bash scripts/test_impresa.sh                     # impresa.sh aggiorna su canister spariti o non nostri (nessuna rete)
    node scripts/test_congelati.mjs                  # nessuna rete: migrazioni applicate e src/certificazione invariate (hash), root key locale solo da rete-locale.mjs

La ricevuta contiene il salt segreto: conservala con il documento e non pubblicarla
(i file *.ricevuta.json sono esclusi da git). Per rendere l'impronta non piu'
collegabile a te: cancella la ricevuta (salt) e chiama cancella_autore.

## Aggiornamenti e migrazioni

Lo stato del canister e' inizializzato dalla catena di migrazioni in src/migrations/
(mops). Un file di migrazione gia' applicato non va mai modificato, rinominato o
cancellato: ogni cambio di struttura va in un nuovo file con timestamp successivo.
Prima di ogni deploy: mops check.
src/migrations/20261019_090000.mo importa src/certificazione/CertTree (che usa MerkleTree e Dyadic):
anche quei file sono congelati. node scripts/test_congelati.mjs controlla gli hash delle migrazioni
applicate e di src/certificazione; dopo il deploy di una nuova migrazione va aggiunto il suo hash.

Controllo di compatibilita' con la versione pubblicata: deployed/notarizzazione.most e' la firma
stabile della v0.12.0, ricavata dal tag v0.12.0 con la stessa build che produce il Wasm verificato
(2b40bcd7...4b15). SHA-256 del file: ddc059fe56a97b9cf9ddcdddf02a0fee18e41bf74d822d57aabe91c70ef7437b.
mops.toml lo usa in [canisters.notarizzazione.check-stable]: mops check segnala ogni modifica dei
campi stabili incompatibile con il canister pubblicato. check-limit = 1: al massimo una migrazione
nuova per build.

Dopo ogni upgrade su mainnet il .most va aggiornato dal tag della versione pubblicata, mai da una
build della cartella di lavoro:

    D=$(mktemp -d)
    git archive <tag> | tar -x -C "$D"
    (cd "$D" && mops install)
    (cd "$D" && bash scripts/build_verificabile.sh --solo-hash)   # deve dare l'hash del CHANGELOG per <tag>; altrimenti fermarsi
    mkdir -p deployed && cp "$D/.mops/.build/notarizzazione.most" deployed/
    sha256sum deployed/notarizzazione.most                        # da riportare qui sopra
    rm -rf "$D"

Il nuovo .most va nello stesso commit dell'hash aggiornato.

## Cosa prova e cosa NON prova

La registrazione costituisce una validazione temporale elettronica NON qualificata
ai sensi dell'art. 41, par. 1, del Regolamento (UE) 910/2014: e' ammissibile come
prova in giudizio, ma il suo valore e' liberamente apprezzato dal giudice e non gode
delle presunzioni legali riservate alle marche temporali qualificate.
Per esigenze di data certa opponibile a terzi usa (anche in aggiunta) una marca
temporale qualificata, la PEC o i servizi notarili.

NON e': una marca temporale qualificata; un servizio fiduciario qualificato; una
prova di paternita' o di chi e' l'autore di un'opera; "a prova di manomissione"
(i controller del canister possono aggiornarne il codice).

## Limiti noti

- Il canister non distingue un commitment salato da un hash nudo: la regola del salt
  e' applicata dallo strumento client, non on-chain. Non registrare hash nudi di
  documenti con dati personali.
- Il certificato attesta la testa attuale; la verifica di un singolo evento passa
  dalla catena.
- Testato solo su rete locale; nessun audit di sicurezza; reset della quota dopo
  24 ore non testato; il limite per Principal si aggira con molti Principal.
- Il commitment resta per sempre on-chain; i Principal e i nodi ICP possono
  comportare trattamenti e trasferimenti da valutare ai sensi del GDPR.
- Dopo cancella_autore il Principal resta nelle tabelle interne dei limiti (contatore e
  inizio della finestra giornaliera): non esposte da alcuna funzione, ma leggibili dai
  nodi della subnet; da valutare nella DPIA.
- Registrare richiede l'autorizzazione di un controllore: chi gestisce il canister
  decide chi puo' usarlo.

## Avvertenza legale

Questo software non costituisce consulenza legale. Prima di offrirlo a terzi va
verificato con un professionista se il servizio rientri tra i servizi fiduciari
(eIDAS) e nel perimetro NIS2, e vanno predisposti DPIA, informativa e accordi
sul trattamento dei dati. Nessuna garanzia.

## Verifica indipendente

Chiunque puo' verificare il registro senza fidarsi di noi, con la libreria ufficiale DFINITY:

```
npm install
node scripts/verifica.mjs              # rete locale
node scripts/verifica.mjs --rete ic     # mainnet
```

Lo script ricalcola l'intera catena NT1 e controlla che la testa sia firmata dalla subnet Internet Computer (certified data). Esito atteso: `CATENA OK` e `CERTIFICATO OK`.

Prova di un singolo documento, senza scaricare la catena (certificato + witness dell'albero):

```
node scripts/verifica.mjs --evento 0
node scripts/verifica.mjs --evento 0 --archivio   # prova conservata: accetta certificati vecchi e ne riporta la data
```

Struttura dell'albero certificato: `["eventi", be64(id)]` -> entryHash, `["testa"]` -> testa della catena, `["lunghezza"]` -> be64(numero di eventi). be64 = intero senza segno a 8 byte, big-endian.

Dopo ogni upgrade da una versione precedente alla 0.8 un controllore esegue `certifica_lotto` finche' `stato_certificazione` restituisce `completo = true`.

**Codice di terze parti:** `src/certificazione/` e' un porting a mo:core di [ic-certification](https://github.com/nomeata/ic-certification) di Joachim Breitner, licenza Apache-2.0 (vedi `src/certificazione/LICENSE-ic-certification`), generato da `scripts/porta_certificazione.py`.

## Build verificabile

Chiunque puo' controllare che il canister esegua esattamente il codice di questo repository:

```
git clone <repository> && cd notarizzazione && git checkout v0.12.0   # il tag della versione installata sul canister
mops install
bash scripts/build_verificabile.sh --rete ic --canister <id-del-canister>
```

Lo script ricompila con le versioni bloccate (moc 2.0.0, mo:core 2.6.2, mo:sha2 0.2.5), applica gli stessi passi della recipe di icp-cli, verifica che gli endpoint esportati corrispondano a `src/main.did` (piu' quelli di sistema elencati in `src/endpoint_nascosti.txt`) e confronta lo SHA-256 con il module hash pubblico del canister. Esito atteso: `BUILD VERIFICATA`. Gli hash di ogni versione sono nel CHANGELOG.

Controllo di salute (solo controller): `python3 scripts/cicli.py [--rete ic]` -> cicli, autonomia, impostazioni di sicurezza. Esito atteso: `SALUTE OK`.

## Un canister per impresa

Ogni impresa cliente ha il proprio canister, con lo stesso Wasm verificato: dati, catena e prove separati; alla chiusura del rapporto il canister si elimina (cancellazione reale). Il cliente non e' mai controller.

```
bash scripts/impresa.sh crea --etichetta <nome-interno> [--rete ic] [--subnet <id>]
bash scripts/impresa.sh elenco
bash scripts/impresa.sh aggiorna [--rete ic]
bash scripts/impresa.sh chiudi --etichetta <nome-interno> [--rete ic]
```

`aggiorna` controlla prima di ogni stop/snapshot/upgrade che il canister esista e che `cybervault-prod` ne sia controller: sulla rete locale (che dopo un riavvio perde i canister e puo' riassegnare gli stessi ID) un'impresa che non passa il controllo viene saltata con un AVVISO; con `--rete ic` e' sempre un errore bloccante.

Lo snapshot di sicurezza che `aggiorna` crea prima di ogni upgrade occupa quanto i dati del canister (nella prova locale della v0.12.0: 192 MiB per 5.000 eventi, che raddoppiano la memoria indicata da `icp canister status`) e su mainnet costa cicli finche' resta. Va cancellato dopo un periodo di verifica: proposta 14 giorni dall'upgrade, se la build e' verificata e `verifica.mjs` da' esito positivo. Comando previsto, non ancora implementato: `impresa.sh pulisci-snapshot [--giorni 14] [--rete ic]`.

Alla chiusura l'impresa riceve l'esportazione verificata (`scripts/esporta.mjs`): la prova resta verificabile offline anche dopo l'eliminazione del canister.

La corrispondenza canister -> impresa resta in un registro privato locale, mai on-chain.

## Licenza

Copyright (C) 2026 Khereddine Saadaoui
Licenza GNU Affero General Public License v3.0 (AGPL-3.0). Vedi LICENSE.
Licenze commerciali disponibili su richiesta.

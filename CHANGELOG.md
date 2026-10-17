# Changelog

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

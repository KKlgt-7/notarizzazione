# Notarizzazione

Minimal Motoko canister for the Internet Computer that registers the SHA-256
hash of a document and returns a timestamp and the caller's Principal.
Only the hash is stored on-chain, never the document.

Canister Motoko minimale per Internet Computer: registra l'impronta SHA-256 di
un documento e restituisce timestamp e Principal del chiamante. On-chain va
solo l'hash, mai il documento.

## API

| Function | Type | Description |
|---|---|---|
| registra_impronta(hash) | update | Registers a SHA-256 hex hash (64 chars). First registration wins; repeating it returns the original receipt. Anonymous callers are rejected. Limit: 100 new registrations per Principal per 24h. |
| verifica_impronta(hash) | query | Returns the receipt (timestamp, caller) or null. |
| totale_documenti() | query | Number of registered hashes. |
| versione() | query | Version string. |

Timestamp is in nanoseconds since the Unix epoch. State is stable across
upgrades (persistent actor).

## Build and run locally

Requires Node.js, mops, icp-cli and Docker (for the local network).

    mops install
    mops toolchain use moc 2.0.0
    icp network start -d
    icp deploy
    icp canister call notarizzazione totale_documenti '()'

Calls from the anonymous identity are rejected by design: create an identity
with `icp identity new` and set it as default.

## Legal notice (Italia / UE)

This software provides a technical proof of existence and priority. It is NOT
by itself a qualified electronic time stamp under eIDAS (Reg. EU 910/2014,
art. 42). Legal value must be assessed with a qualified professional.
Hashes and Principals may constitute personal data under GDPR: assess your
obligations before processing data of third parties.

Questo software fornisce una prova tecnica di esistenza e anteriorita'. Non e'
di per se' una validazione temporale elettronica qualificata ai sensi di
eIDAS. Il valore legale va verificato con un professionista.

No warranty. Not audited. Do not use in production without a security review.

## License

Copyright (C) 2026 Khereddine Saadaoui

Licensed under the GNU Affero General Public License v3.0 (AGPL-3.0).
See the LICENSE file. Commercial licensing available on request.

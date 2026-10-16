# Notarizzazione

Minimal Motoko canister for the Internet Computer that registers the SHA-256
hash of a document and returns a timestamp and the caller's Principal.
Only the hash is stored on-chain, never the document.

Canister Motoko minimale per Internet Computer: registra l'impronta SHA-256 di
un documento e restituisce timestamp e Principal del chiamante. On-chain va
solo l'hash, mai il documento.

Version 0.3.0 - first public-review candidate. NOT ready for critical production use.

## API

| Function | Type | Description |
|---|---|---|
| registra_impronta(hash) | update | Registers a SHA-256 hex hash (64 chars, case-insensitive). First registration wins; repeating it returns the original receipt without using quota. Anonymous callers are rejected. Limit: 100 new registrations per Principal per 24h. |
| cancella_impronta(hash) | update | Deletes a record. Only the Principal that registered it can do so. The quota is not reset. |
| verifica_impronta(hash) | query | Returns the receipt (timestamp, caller) or null. Open to anyone, including anonymous callers. |
| totale_documenti() | query | Number of registered hashes. |
| versione() | query | Version string. |

Timestamp is in nanoseconds since the Unix epoch. State is stable across
upgrades (persistent actor).

## What a receipt proves (and what it does not)

The receipt says: at the time of registration, this Principal registered this
hash, according to this canister. It is returned by a query to the canister,
so by itself it is NOT an independently verifiable cryptographic proof: a third
party must trust the canister and its controllers.

Consequences to be aware of:
- After a deletion, anyone can register the same hash again with a newer
  timestamp. The absence of a receipt does not prove that a document never
  existed, and a deleted receipt cannot be proven from this registry.
- The daily limit is per Principal: someone creating many Principals can bypass it.
- Anyone who has the document can compute its hash and see when it was
  registered and by which Principal. A Principal is a pseudonym, but may become
  personal data if linked to a person.
- The controllers of the canister can upgrade its code.

## Tested

Run `./scripts/test.sh` (18 checks; add `--full` for the 100-registration limit).
Covered: malformed hashes, anonymous callers, duplicates, upper-case hashes,
unauthorised deletion, deletion by the owner, re-registration after deletion,
consistency of the total.

Not verified yet: quota reset after 24 hours; the upgrade from 0.2 to 0.3.0
(an earlier upgrade 0.2 to 0.3-dev preserved state); security audit.

## Build and run locally

Requires Node.js, mops, icp-cli and Docker (for the local network).

    mops install
    mops toolchain use moc 2.0.0
    icp network start -d
    icp deploy
    ./scripts/test.sh

Calls from the anonymous identity are rejected by design for write calls:
create an identity with `icp identity new` and set it as default.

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

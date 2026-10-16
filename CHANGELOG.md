# Changelog

## 0.3.0
- Added `cancella_impronta`: only the principal that registered a hash can delete it.
- Deleting a record does not reset the daily quota of the owner.
- After a deletion anyone can register the same hash again (new timestamp).
- Added `scripts/test.sh`: repeatable tests (use `--full` for the 100-limit test).
- Version string is now "0.3.0".

## 0.2
- Strict SHA-256 hex validation, daily limit of 100 new registrations per Principal,
  `totale_documenti`, `versione`.

## 0.1
- First release: `registra_impronta`, `verifica_impronta`.

#!/usr/bin/env bash
# Build verificabile di Cybervault.
# Ricostruisce il Wasm con gli STESSI passi della recipe @dfinity/motoko@v5.0.0 usata da icp-cli
# (mops build + metadati "moc:version" e "template:type", senza shrink ne' gzip),
# controlla gli endpoint contro src/main.did e confronta lo SHA-256 con il module hash del canister.
#
# Uso: bash scripts/build_verificabile.sh [--rete ic] [--canister <id|nome>] [--solo-hash]
#   --solo-hash   stampa solo l'hash ricostruito (per il CHANGELOG), senza interrogare il canister
#   --salva FILE  salva anche il Wasm ricostruito (quello esatto dell'hash) in FILE
set -euo pipefail
cd "$(dirname "$0")/.."

RETE=(); CAN="notarizzazione"; SOLO=0; SALVA=""
while [ $# -gt 0 ]; do
  case "$1" in
    --rete) [ "${2:-}" = "ic" ] && RETE=(-e ic); shift 2 ;;
    --canister) CAN="${2:?manca il valore di --canister}"; shift 2 ;;
    --solo-hash) SOLO=1; shift ;;
    --salva) SALVA="${2:?manca il file}"; shift 2 ;;
    *) echo "opzione sconosciuta: $1" >&2; exit 2 ;;
  esac
done

for c in mops ic-wasm sha256sum; do command -v "$c" >/dev/null || { echo "manca $c" >&2; exit 1; }; done
MOC="$(mops toolchain bin moc)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
W="$TMP/notarizzazione.wasm"

# Stessi passi della recipe (vedi: icp build notarizzazione --debug)
mops build notarizzazione --output .mops/.build >/dev/null
cp .mops/.build/notarizzazione.wasm "$W"
ic-wasm "$W" -o "$W" metadata "moc:version" -d "$("$MOC" --version)" --keep-name-section
ic-wasm "$W" -o "$W" metadata "template:type" -d "motoko" --keep-name-section

# Il Wasm deve esporre esattamente l'interfaccia pubblicata
if ! ic-wasm "$W" check-endpoints --candid src/main.did --hidden src/endpoint_nascosti.txt; then
  echo "ENDPOINT NON CONFORMI a src/main.did" >&2; exit 1
fi

H="$(sha256sum "$W" | cut -d' ' -f1)"
if [ -n "$SALVA" ]; then cp "$W" "$SALVA"; fi
if [ "$SOLO" = 1 ]; then echo "$H"; exit 0; fi
echo "Commit:            $(git rev-parse --short HEAD)$(git diff --quiet HEAD -- src mops.toml icp.yaml || echo ' (con modifiche locali!)')"
echo "Compilatore:       $("$MOC" --version)"
echo "Wasm ricostruito:  $H"

M="$(icp canister status "$CAN" "${RETE[@]}" 2>/dev/null | sed -n 's/.*[Mm]odule hash: *0x\([0-9a-fA-F]*\).*/\1/p')"
[ -n "$M" ] || { echo "module hash del canister non trovato" >&2; exit 1; }
echo "Module hash rete:  $M"
if [ "$H" = "$M" ]; then
  echo "BUILD VERIFICATA: il canister esegue esattamente questo codice"
else
  echo "NON CORRISPONDE: il canister non esegue questo codice (versione, compilatore o sorgenti diversi)" >&2
  exit 1
fi

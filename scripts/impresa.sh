#!/usr/bin/env bash
# Fabbrica (versione script) dei canister per impresa cliente.
# Ogni impresa ha il SUO canister, con lo stesso Wasm verificato di questo repository (stesso hash).
#
#   bash scripts/impresa.sh crea --etichetta <nome-interno> [--rete ic] [--subnet <id-subnet>]
#   bash scripts/impresa.sh elenco
#
# - Controller: SOLO cybervault-prod (il cliente non e' mai controller).
# - Freezing threshold 90 giorni gia' alla creazione.
# - L'etichetta dell'impresa resta SOLO nel registro privato locale ~/cybervault-registro (mai on-chain, mai su git).
set -euo pipefail
cd "$(dirname "$0")/.."
ID_PROD="cybervault-prod"
REG_DIR="$HOME/cybervault-registro"; REG="$REG_DIR/imprese.tsv"
cmd="${1:-}"; [ $# -gt 0 ] && shift
RETE=(-n local); NOME_RETE="locale"; SUBNET=(); ETICHETTA=""
while [ $# -gt 0 ]; do
  case "$1" in
    --rete) [ "${2:-}" = "ic" ] && { RETE=(-n ic); NOME_RETE="mainnet"; }; shift 2 ;;
    --subnet) SUBNET=(--subnet "${2:?manca id subnet}"); shift 2 ;;
    --etichetta) ETICHETTA="${2:-}"; shift 2 ;;
    *) echo "opzione sconosciuta: $1" >&2; exit 2 ;;
  esac
done

case "$cmd" in
  crea)
    [[ "$ETICHETTA" =~ ^[a-z0-9-]{3,40}$ ]] || { echo "serve --etichetta: 3-40 caratteri, minuscole, cifre, trattini" >&2; exit 2; }
    mkdir -p "$REG_DIR"; chmod 700 "$REG_DIR"
    if [ -f "$REG" ] && cut -f3 "$REG" | grep -qx "$ETICHETTA"; then echo "etichetta gia' usata: $ETICHETTA" >&2; exit 1; fi
    P="$(icp identity principal --identity "$ID_PROD")"
    WASM="$REG_DIR/notarizzazione-$(git rev-parse --short HEAD).wasm"
    echo "1/4 Build verificata del Wasm"
    H="$(bash scripts/build_verificabile.sh --solo-hash --salva "$WASM" | tail -1)"
    [[ "$H" =~ ^[0-9a-f]{64}$ ]] || { echo "build non riuscita" >&2; exit 1; }
    echo "    hash $H"
    echo "2/4 Creo il canister ($NOME_RETE) - password di $ID_PROD"
    ID="$(icp canister create --detached -q --controller "$P" --freezing-threshold 90d "${SUBNET[@]}" "${RETE[@]}" --identity "$ID_PROD" | tail -1)"
    [ -n "$ID" ] || { echo "creazione non riuscita" >&2; exit 1; }
    echo "    canister $ID"
    echo "3/4 Installo il Wasm verificato - password di $ID_PROD"
    icp canister install "$ID" --wasm "$WASM" --mode install -y "${RETE[@]}" --identity "$ID_PROD"
    printf '%s\t%s\t%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$NOME_RETE" "$ETICHETTA" "$ID" "$H" >> "$REG"
    chmod 600 "$REG"
    echo "4/4 Registrato nel registro privato $REG"
    echo "FATTO: impresa '$ETICHETTA' -> canister $ID (rete $NOME_RETE, Wasm $H)"
    ;;
  elenco)
    if [ -f "$REG" ]; then column -t -s $'\t' "$REG"; else echo "nessuna impresa registrata"; fi
    ;;
  *)
    echo "Uso: bash scripts/impresa.sh crea --etichetta <nome> [--rete ic] [--subnet <id>] | elenco" >&2; exit 2 ;;
esac

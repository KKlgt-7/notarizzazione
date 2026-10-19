#!/usr/bin/env bash
# Test di equivalenza v0.11.1 -> codice attuale (SOLO RETE LOCALE).
# Confronta, evento per evento, radice dell'albero certificato, witness (testa, lunghezza,
# eventi presenti e assenti) e formula NT1 tra la versione vecchia e quella attuale, e misura
# l'allocazione per registrazione voce per voce.
#
# Uso: bash scripts/test_equivalenza.sh [--eventi 5000] [--nt1 5000] [--seme 42] [--misura 200]
#
# La versione vecchia e' il tag v0.11.1 (o il merge adc8d67 se il tag manca), controllata
# ricostruendone il Wasm: deve avere hash 210ff7c7...5469. Il banco gira in un canister di prova
# con l'identita' locale in chiaro t-equivalenza (mai controller del canister di produzione).
set -euo pipefail
cd "$(dirname "$0")/.."

EVENTI=5000; NT1=5000; SEME=42; MISURA=200
while [ $# -gt 0 ]; do
  case "$1" in
    --eventi) EVENTI="$2"; shift 2 ;;
    --nt1) NT1="$2"; shift 2 ;;
    --seme) SEME="$2"; shift 2 ;;
    --misura) MISURA="$2"; shift 2 ;;
    *) echo "opzione sconosciuta: $1" >&2; exit 2 ;;
  esac
done

HASH_VECCHIO="210ff7c71146823e2761ccff96428ab0f80e63af286bc19d29960b920f395469"
ID=t-equivalenza
DIR=.equivalenza
mkdir -p "$DIR"

# 1. Versione vecchia: tag v0.11.1, altrimenti il merge adc8d67; deve dare il Wasm atteso.
if git rev-parse -q --verify "v0.11.1^{commit}" >/dev/null; then REF=v0.11.1; else REF=adc8d67; fi
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
git archive "$REF" | tar -x -C "$TMP"
(cd "$TMP" && mops install >/dev/null 2>&1)
H="$(bash "$TMP/scripts/build_verificabile.sh" --solo-hash 2>/dev/null | tail -1)"
if [ "$H" != "$HASH_VECCHIO" ]; then
  echo "STOP: $REF non produce il Wasm della v0.11.1 (ottenuto $H)" >&2; exit 1
fi
echo "Versione vecchia: $REF ($(git rev-parse --short "$REF^{commit}")), Wasm $H"
rm -rf "$DIR/vecchia"; mkdir -p "$DIR/vecchia"
cp -r "$TMP/src/certificazione" "$DIR/vecchia/certificazione"

# 2. Compilazione del banco (stesso moc e stesse dipendenze del canister)
MOC="$(mops toolchain bin moc)"
# shellcheck disable=SC2046
"$MOC" -c $(mops sources) test/equivalenza/Banco.mo -o "$DIR/banco.wasm" 2>"$DIR/avvisi.txt" || { cat "$DIR/avvisi.txt"; exit 1; }

# 3. Canister di prova sulla rete locale, con un'identita' di test in chiaro
icp identity principal --identity "$ID" >/dev/null 2>&1 || icp identity new "$ID" --storage plaintext >/dev/null
P="$(icp identity principal --identity "$ID")"
SALDO="$(icp cycles balance --identity "$ID" 2>/dev/null | grep -oE '[0-9_]+' | head -1 | tr -d _)"
if [ "${SALDO:-0}" -lt 5000000000000 ]; then
  icp cycles transfer 10t "$P" --identity anonymous </dev/null >/dev/null   # cicli finti della rete locale
fi
CAN="$(cat "$DIR/canister_id" 2>/dev/null || true)"
if [ -z "$CAN" ] || ! icp canister status "$CAN" --identity "$ID" >/dev/null 2>&1; then
  CAN="$(icp canister create --detached -q --controller "$P" --identity "$ID" | tail -1)"
  echo "$CAN" > "$DIR/canister_id"
fi
# Protezione: il reinstall cancella lo stato. Mai su un canister protetto (elenco locale
# .equivalenza/protetti, un ID per riga) ne' su uno che abbia controller diversi da $ID.
if [ -f "$DIR/protetti" ] && grep -qxF "$CAN" "$DIR/protetti"; then
  echo "STOP: $CAN e' nell'elenco dei canister protetti, nessun reinstall" >&2; exit 1
fi
CTRL="$(icp canister status "$CAN" --identity "$ID" 2>/dev/null | sed -n 's/.*controller: *//p' | sort -u)"
if [ "$CTRL" != "$P" ]; then
  echo "STOP: $CAN ha controller diversi dal solo $ID ($(echo $CTRL)), nessun reinstall" >&2; exit 1
fi
icp canister install "$CAN" --wasm "$DIR/banco.wasm" --mode reinstall -y --identity "$ID" >/dev/null
echo "Banco: canister locale $CAN"

call() { icp canister call "$CAN" "$@" --identity "$ID"; }
numero() { grep -oE "$1 = [0-9_]+" | head -1 | cut -d' ' -f3 | tr -d _; }

# 4. Equivalenza
call reset "($SEME : nat64)" >/dev/null
FATTI=0
while [ "$FATTI" -lt "$EVENTI" ]; do
  R="$(call passo '(250)')"
  FATTI="$(echo "$R" | numero eventi)"
  if [ "$(echo "$R" | numero errori)" != "0" ]; then echo "$R"; echo "EQUIVALENZA FALLITA" >&2; exit 1; fi
  printf '.'
done
echo
CASI=0
while [ "$CASI" -lt "$((EVENTI + NT1))" ]; do
  R="$(call passoNt1 '(1000)')"
  CASI="$(echo "$R" | numero casiNt1)"
done
if [ "$(echo "$R" | numero errori)" != "0" ]; then echo "$R"; echo "EQUIVALENZA FALLITA" >&2; exit 1; fi
echo "Eventi confrontati: $FATTI (radice e 5 witness dopo ognuno); casi NT1: $CASI; seme $SEME"

# 5. Misura dell'allocazione (byte per registrazione, media), sullo stesso albero
M="$(call misura "($MISURA)")"
if [ "$(echo "$M" | numero errori)" != "0" ]; then echo "$M"; echo "EQUIVALENZA FALLITA" >&2; exit 1; fi
echo "$M" | tr -d '\n' | sed -E 's/ +/ /g' | sed -E 's/(vecchia|nuova) = /\n  \1: /g; s/\)$//'; echo
echo "EQUIVALENZA OK"

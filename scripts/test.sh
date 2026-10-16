#!/usr/bin/env bash
# Test ripetibili per Notarizzazione (rete locale attiva, canister pubblicato).
# Uso: ./scripts/test.sh          test rapidi
#      ./scripts/test.sh --full   aggiunge il test del limite di 100 (lento)
set -u
CAN=notarizzazione
RUN=$(date +%s)
OWNER="t-owner-$RUN"
OTHER="t-other-$RUN"
PASS=0
FAIL=0

call() { icp canister call "$CAN" "$@" 2>&1; }
hashof() { echo -n "test-$RUN-$1" | sha256sum | cut -d' ' -f1; }
total() { call totale_documenti '()' | grep -o -E '[0-9_]+ : nat' | cut -d' ' -f1 | tr -d '_'; }
tstamp() { echo "$1" | grep -o -E 'timestamp = [0-9_]+' | head -n1; }

check() {
  if echo "$3" | grep -q -F -- "$2"; then
    echo "OK    $1"; PASS=$((PASS+1))
  else
    echo "FAIL  $1 (atteso: $2)"; echo "$3" | head -n 4; FAIL=$((FAIL+1))
  fi
}
check_eq() {
  if [ "$2" = "$3" ]; then
    echo "OK    $1"; PASS=$((PASS+1))
  else
    echo "FAIL  $1 (atteso: $2, ottenuto: $3)"; FAIL=$((FAIL+1))
  fi
}

icp identity new "$OWNER" --storage plaintext >/dev/null 2>&1
icp identity new "$OTHER" --storage plaintext >/dev/null 2>&1

H=$(hashof a)
UP=$(echo "$H" | tr a-f A-F)
G=$(printf 'g%.0s' $(seq 1 64))
T0=$(total)

out=$(call registra_impronta '("ciao")' --identity "$OWNER")
check "hash troppo corto rifiutato" "Hash non valido" "$out"
out=$(call registra_impronta "(\"$G\")" --identity "$OWNER")
check "64 caratteri non esadecimali rifiutati" "Hash non valido" "$out"
out=$(call registra_impronta "(\"$H\")" --identity anonymous)
check "anonimo non puo' registrare" "anonimo" "$out"

R1=$(call registra_impronta "(\"$H\")" --identity "$OWNER")
check "proprietario registra" "ok = record" "$R1"
TS1=$(tstamp "$R1")
check_eq "totale +1 dopo registrazione" "$((T0+1))" "$(total)"

R2=$(call registra_impronta "(\"$H\")" --identity "$OWNER")
check_eq "duplicato: ricevuta originale" "$TS1" "$(tstamp "$R2")"
check_eq "duplicato: totale invariato" "$((T0+1))" "$(total)"

out=$(call verifica_impronta "(\"$H\")" --identity anonymous)
check "verifica anonima" "opt record" "$out"
out=$(call verifica_impronta "(\"$UP\")" --identity anonymous)
check "verifica con maiuscole" "opt record" "$out"

out=$(call cancella_impronta "(\"$H\")" --identity "$OTHER")
check "altro Principal non puo' cancellare" "Non autorizzato" "$out"
out=$(call cancella_impronta "(\"$H\")" --identity anonymous)
check "anonimo non puo' cancellare" "anonimo" "$out"
check_eq "totale invariato dopo tentativi respinti" "$((T0+1))" "$(total)"

out=$(call cancella_impronta "(\"$H\")" --identity "$OWNER")
check "proprietario cancella" "variant { ok }" "$out"
out=$(call verifica_impronta "(\"$H\")" --identity anonymous)
check "dopo la cancellazione: null" "(null)" "$out"
out=$(call cancella_impronta "(\"$H\")" --identity "$OWNER")
check "seconda cancellazione: non trovata" "non trovata" "$out"
check_eq "totale tornato al valore iniziale" "$T0" "$(total)"

R3=$(call registra_impronta "(\"$H\")" --identity "$OTHER")
check "altro Principal puo' registrare dopo la cancellazione" "ok = record" "$R3"
NEW=$(tstamp "$R3")
check_eq "timestamp nuovo dopo la cancellazione" "si" "$([ -n "$NEW" ] && [ "$NEW" != "$TS1" ] && echo si || echo no)"

if [ "${1:-}" = "--full" ]; then
  LIM="t-lim-$RUN"
  icp identity new "$LIM" --storage plaintext >/dev/null 2>&1
  OKS=0; ERRS=0
  for i in $(seq 1 101); do
    r=$(call registra_impronta "(\"$(hashof lim$i)\")" --identity "$LIM")
    if echo "$r" | grep -q "ok = record"; then OKS=$((OKS+1)); else ERRS=$((ERRS+1)); fi
  done
  check_eq "limite: 100 registrazioni accettate" "100" "$OKS"
  check_eq "limite: la 101esima e' rifiutata" "1" "$ERRS"
fi

echo
echo "Riuscite: $PASS  Fallite: $FAIL"
[ "$FAIL" -eq 0 ]

#!/usr/bin/env bash
# Test ripetibili per Notarizzazione vault-core (rete locale attiva, canister pubblicato).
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
lung() { call testa_catena '()' | grep -o -E 'lunghezza = [0-9_]+' | cut -d' ' -f3 | tr -d '_'; }
testa() { call testa_catena '()' | grep -o -E 'entryHash = blob "[^"]*"'; }

ok() { echo "OK    $1"; PASS=$((PASS+1)); }
ko() { echo "FAIL  $1"; FAIL=$((FAIL+1)); }
check() { if echo "$3" | grep -q -F -- "$2"; then ok "$1"; else ko "$1 (atteso: $2)"; echo "$3" | head -n 4; fi; }
check_not() { if echo "$3" | grep -q -F -- "$2"; then ko "$1 (non atteso: $2)"; else ok "$1"; fi; }
check_eq() { if [ "$2" = "$3" ]; then ok "$1"; else ko "$1 (atteso: $2, ottenuto: $3)"; fi; }

icp identity new "$OWNER" --storage plaintext >/dev/null 2>&1
icp identity new "$OTHER" --storage plaintext >/dev/null 2>&1
STRANGER="t-x-$RUN"
icp identity new "$STRANGER" --storage plaintext >/dev/null 2>&1
P_OWNER=$(icp identity principal --identity "$OWNER")
P_OTHER=$(icp identity principal --identity "$OTHER")
echo "Autorizzo le identita di test: inserisci la password di cybervault-prod quando richiesta"
check "controllore autorizza OWNER" "variant { ok }" "$(icp canister call "$CAN" autorizza "(principal \"$P_OWNER\")" --identity cybervault-prod)"
check "controllore autorizza OTHER" "variant { ok }" "$(icp canister call "$CAN" autorizza "(principal \"$P_OTHER\")" --identity cybervault-prod)"
check "non controllore non puo autorizzare" "Solo un controllore" "$(call autorizza "(principal \"$P_OTHER\")" --identity "$OTHER")"

H=$(hashof a)
check "non autorizzato non puo registrare" "Non autorizzato a registrare" "$(call registra_impronta "(\"$(hashof z)\")" --identity "$STRANGER")"
UP=$(echo "$H" | tr a-f A-F)
G=$(printf 'g%.0s' $(seq 1 64))
T0=$(total)
L0=$(lung)

check "hash troppo corto rifiutato" "Hash non valido" "$(call registra_impronta '("ciao")' --identity "$OWNER")"
check "64 caratteri non esadecimali rifiutati" "Hash non valido" "$(call registra_impronta "(\"$G\")" --identity "$OWNER")"
check "anonimo non puo' registrare" "anonimo" "$(call registra_impronta "(\"$H\")" --identity anonymous)"

check "proprietario registra" "nuova = true" "$(call registra_impronta "(\"$H\")" --identity "$OWNER")"
check_eq "totale +1" "$((T0+1))" "$(total)"
check_eq "catena +1 evento" "$((L0+1))" "$(lung)"
check "duplicato: ricevuta esistente" "nuova = false" "$(call registra_impronta "(\"$H\")" --identity "$OWNER")"
check_eq "duplicato: catena invariata" "$((L0+1))" "$(lung)"
check "duplicato da un altro: nessuna ricevuta" "registrata da un altro" "$(call registra_impronta "(\"$H\")" --identity "$OTHER")"

V=$(call verifica_impronta "(\"$H\")" --identity anonymous)
check "verifica anonima: attiva" "attiva" "$V"
check_not "verifica pubblica senza Principal" "principal" "$V"
check "verifica con maiuscole" "attiva" "$(call verifica_impronta "(\"$UP\")" --identity anonymous)"

check "altro Principal non puo' revocare" "Non autorizzato" "$(call revoca_impronta "(\"$H\")" --identity "$OTHER")"
check "anonimo non puo' revocare" "anonimo" "$(call revoca_impronta "(\"$H\")" --identity anonymous)"
check_eq "catena invariata dopo tentativi respinti" "$((L0+1))" "$(lung)"

check "proprietario revoca" "nuova = true" "$(call revoca_impronta "(\"$H\")" --identity "$OWNER")"
check_eq "revoca aggiunge un evento" "$((L0+2))" "$(lung)"
check "verifica dopo la revoca: revocata" "revocata" "$(call verifica_impronta "(\"$H\")" --identity anonymous)"
check "seconda revoca rifiutata" "Gia" "$(call revoca_impronta "(\"$H\")" --identity "$OWNER")"
check "nessuno puo' riprendersi l'impronta" "non registrabile" "$(call registra_impronta "(\"$H\")" --identity "$OTHER")"
check_eq "totale invariato dopo la revoca" "$((T0+1))" "$(total)"

TESTA=$(testa)
check "altro Principal non puo' cancellare l'autore" "Non autorizzato" "$(call cancella_autore "(\"$H\")" --identity "$OTHER")"
check "proprietario cancella l'autore" "variant { ok }" "$(call cancella_autore "(\"$H\")" --identity "$OWNER")"
check_eq "catena intatta dopo cancella_autore" "$TESTA" "$(testa)"
check "dopo cancella_autore nessuno puo' agire" "Non autorizzato" "$(call cancella_autore "(\"$H\")" --identity "$OWNER")"

check "verifica indipendente della catena" "CATENA OK" "$(python3 "$(dirname "$0")/verifica_catena.py" "$CAN" 2>&1)"
check "verifica JS @icp-sdk/core (catena + certificato)" "CERTIFICATO OK" "$(node "$(dirname "$0")/verifica.mjs" --canister "$CAN" 2>&1)"
check "non controllore non puo certificare" "Solo un controllore" "$(call certifica_lotto "(10)" --identity "$OTHER")"
check "albero certificato completo" "completo = true" "$(call stato_certificazione "()")"
check "prova del singolo evento (witness)" "PROVA EVENTO OK" "$(node "$(dirname "$0")/verifica.mjs" --canister "$CAN" --evento 0 2>&1)"
check "build verificata (Wasm = module hash)" "BUILD VERIFICATA" "$(bash "$(dirname "$0")/build_verificabile.sh" --canister "$CAN" 2>&1)"

# Porting riproducibile: src/certificazione = output di porta_certificazione.py sul commit esatto di ic-certification
porting() {
  local t; t="$(mktemp -d)"
  git clone -q https://github.com/nomeata/ic-certification.git "$t/ic" 2>&1 || { echo "clone non riuscito"; rm -rf "$t"; return; }
  git -C "$t/ic" checkout -q 443a34010eb277f6fec7dd3567d18c08bf8645c2 2>&1
  if [ "$(git -C "$t/ic" rev-parse HEAD)" != "443a34010eb277f6fec7dd3567d18c08bf8645c2" ]; then echo "commit diverso"; rm -rf "$t"; return; fi
  python3 -I "$(dirname "$0")/porta_certificazione.py" "$t/ic" "$t/out" >/dev/null 2>&1 \
    && diff -r "$(dirname "$0")/../src/certificazione" "$t/out" && echo "PORTING RIPRODUCIBILE"
  rm -rf "$t"
}
check "porting riproducibile (ic-certification 443a340)" "PORTING RIPRODUCIBILE" "$(porting 2>&1)"
check "file congelati: migrazioni applicate, src/certificazione, root key solo da rete-locale.mjs" "Fallite 0" "$(node "$(dirname "$0")/test_congelati.mjs" 2>&1)"
check "impresa.sh aggiorna: canister sparito (locale avviso, mainnet errore)" "Fallite: 0" "$(bash "$(dirname "$0")/test_impresa.sh" 2>&1)"
check "equivalenza v0.11.1 -> attuale (radice, witness, NT1)" "EQUIVALENZA OK" "$(bash "$(dirname "$0")/test_equivalenza.sh" --eventi 1000 --nt1 1000 --misura 50 2>&1)"

# Demo web: registro demo separato (demo/avvia.sh), identita' demo-locale, mai cybervault-prod.
REG_DEMO="$(cat "$(dirname "$0")/../demo/.locale/registro.txt" 2>/dev/null || echo manca-registro-demo)"
P_DEMO="$(node "$(dirname "$0")/test_demo.mjs" prepara 2>&1)"
check "demo: demo-locale autorizza l'identita' di test" "variant { ok }" "$(icp canister call "$REG_DEMO" autorizza "(principal \"$P_DEMO\")" -n local --identity demo-locale 2>&1)"
DEMO_OUT="$(node "$(dirname "$0")/test_demo.mjs" 2>&1)"
for v in "impronta NTC1 uguale a notarizza.py" "formula NT1 uguale al verificatore" "CSV del fascicolo senza sali" \
  "build della demo rifiutata fuori dalla rete locale" "registrazione nel registro demo" \
  "verifica superata (firma della rete + witness)" "file modificato di un byte: manomesso" \
  "catena collegata a precedente e successivo" "fascicolo JSON riverificato offline" \
  "ricevuta della demo valida per notarizza.py" "registro demo esegue il Wasm verificato"; do
  check "demo: $v" "OK    $v" "$DEMO_OUT"
done
check "demo: revoca l'identita' di test" "variant { ok }" "$(icp canister call "$REG_DEMO" revoca_autorizzazione "(principal \"$P_DEMO\")" -n local --identity demo-locale 2>&1)"

echo
echo "Riuscite: $PASS  Fallite: $FAIL"
[ "$FAIL" -eq 0 ]

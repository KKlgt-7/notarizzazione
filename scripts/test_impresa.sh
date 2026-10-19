#!/usr/bin/env bash
# Test di `impresa.sh aggiorna` su canister del registro che non esistono (o non rispondono).
# Usa un registro temporaneo (CYBERVAULT_REGISTRO) e un `icp` finto in testa al PATH: nessuna rete
# viene contattata (nemmeno mainnet), nessuna password, il registro vero non viene letto.
# Il finto `icp` risponde solo a `identity list` e `canister status`; ogni altro comando (stop, snapshot, install...)
# viene registrato come VIETATO e fa fallire il test.
set -u
cd "$(dirname "$0")/.."
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
cat > "$TMP/bin/icp" <<'EOF'
#!/usr/bin/env bash
echo "icp $*" >> "$ICP_FINTO_LOG"
if [ "$1 $2" = "identity list" ]; then
  [ -z "${ICP_FINTO_SENZA_PROD:-}" ] && echo "  cybervault-prod    aaaaa-bbbbb-ccccc-ddddd-eee"
  echo "* prova              fffff-ggggg-hhhhh-iiiii-jjj"; exit 0
fi
if [ "$1 $2" = "canister status" ]; then
  case "$3" in
    sparito-*) echo "Error: Canister $3 was not found." >&2; exit 1 ;;
    muto-*) echo "Error: An error happened during communication with the replica" >&2; exit 1 ;;
    altrui-*) printf 'Canister Id: %s\nCanister Status Report:\n  Controllers:\n    controller: fffff-ggggg-hhhhh-iiiii-jjj\n  Module hash: 0x00\n' "$3"; exit 0 ;;
  esac
fi
echo "VIETATO: icp $*" >> "$ICP_FINTO_LOG"; exit 99
EOF
chmod +x "$TMP/bin/icp"
PASS=0; FAIL=0
ok() { echo "OK    $1"; PASS=$((PASS+1)); }
ko() { echo "FAIL  $1"; FAIL=$((FAIL+1)); }

caso() { # nome, riga del registro, argomenti di aggiorna, esito atteso (0/1), testo atteso
  local reg="$TMP/reg-$RANDOM"; mkdir -p "$reg"
  printf '%s\n' "$2" > "$reg/imprese.tsv"
  export ICP_FINTO_LOG="$reg/icp.log"; : > "$ICP_FINTO_LOG"
  # shellcheck disable=SC2086
  OUT="$(PATH="$TMP/bin:$PATH" CYBERVAULT_REGISTRO="$reg" bash scripts/impresa.sh aggiorna $3 2>&1)"; RC=$?
  [ "$RC" -ne 0 ] && RC=1
  if [ "$RC" = "$4" ] && echo "$OUT" | grep -qF "$5" && ! grep -q VIETATO "$ICP_FINTO_LOG"; then ok "$1"
  else ko "$1 (exit $RC, atteso $4; testo atteso: $5)"; echo "$OUT" | tail -3; grep VIETATO "$ICP_FINTO_LOG"; fi
}

caso "locale: canister sparito -> avviso e salto" \
  "$(printf '2026-01-01T00:00:00Z\tlocale\tprova\tsparito-aaaaa\t0')" "" 0 "AVVISO: prova (sparito-aaaaa) non esiste piu'"
caso "mainnet: canister sparito -> errore bloccante" \
  "$(printf '2026-01-01T00:00:00Z\tmainnet\tprova\tsparito-bbbbb\t0')" "--rete ic" 1 "STOP: stato di prova (sparito-bbbbb) non leggibile su mainnet"
caso "locale: rete che non risponde -> errore bloccante" \
  "$(printf '2026-01-01T00:00:00Z\tlocale\tprova\tmuto-ccccc\t0')" "" 1 "STOP: stato di prova (muto-ccccc) non leggibile su locale"

caso "locale: ID riassegnato (prod non controller) -> avviso e salto" \
  "$(printf '2026-01-01T00:00:00Z\tlocale\tprova\taltrui-ddddd\t0')" "" 0 "AVVISO: prova (altrui-ddddd): cybervault-prod non e' controller"
caso "mainnet: prod non controller -> errore bloccante" \
  "$(printf '2026-01-01T00:00:00Z\tmainnet\tprova\taltrui-eeeee\t0')" "--rete ic" 1 "STOP: prova (altrui-eeeee): cybervault-prod non e' controller su mainnet"
ICP_FINTO_SENZA_PROD=1 caso "principal di cybervault-prod non trovato -> errore bloccante" \
  "$(printf '2026-01-01T00:00:00Z\tlocale\tprova\taltrui-fffff\t0')" "" 1 "STOP: principal di cybervault-prod non trovato"

echo "Riuscite: $PASS  Fallite: $FAIL"
[ "$FAIL" -eq 0 ]

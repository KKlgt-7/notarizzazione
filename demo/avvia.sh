#!/usr/bin/env bash
# Avvio da zero della demo web. SOLO RETE LOCALE.
#
#   bash demo/avvia.sh
#
# 0. ora di sistema confrontata con un riferimento HTTPS (si ferma se lo scarto supera 120 s)
# 1. rete locale (la avvia se serve; rifiuta se non e' su localhost)
# 2. registro demo: canister staccato dal progetto con lo STESSO Wasm verificato di notarizzazione
#    (hash controllato), controller solo demo-locale; separato dal registro di produzione
# 3. interfaccia: icp deploy sito-demo (static-site, header in demo/public/_headers), controller demo-locale.
#    Il vecchio asset canister `demo` non viene piu' pubblicato (resta in icp.yaml; mai reinstall).
#
# Identita': solo demo-locale (in chiaro, solo locale), sempre indicata con --identity. Mai cybervault-prod.
# Da creare una volta sola:  icp identity new demo-locale --storage plaintext
set -euo pipefail
cd "$(dirname "$0")/.."
ID_DEMO="demo-locale"
TMP="/tmp/cybervault-demo"
WASM="$TMP/registro.wasm"
REG_FILE="demo/.locale/registro.txt"

[ -z "${ICP_ENVIRONMENT:-}" ] || [ "$ICP_ENVIRONMENT" = local ] || { echo "STOP: demo solo locale (ICP_ENVIRONMENT=$ICP_ENVIRONMENT)" >&2; exit 1; }
[ -z "${ICP_NETWORK:-}" ] || [ "$ICP_NETWORK" = local ] || { echo "STOP: demo solo locale (ICP_NETWORK=$ICP_NETWORK)" >&2; exit 1; }

echo "0/4 Ora di sistema"
# La rete locale prende l'ora da qui: un orologio sbagliato finisce nella data delle evidenze.
# Sotto WSL l'orologio puo' restare indietro dopo una sospensione del PC. Riferimento: intestazione Date
# di server HTTPS (precisione di 1 secondo, sufficiente). Tolleranza: DEMO_TOLLERANZA_ORA secondi.
TOLL="${DEMO_TOLLERANZA_ORA:-120}"
[[ "$TOLL" =~ ^[0-9]+$ ]] || { echo "STOP: DEMO_TOLLERANZA_ORA non valida: $TOLL" >&2; exit 1; }
RIF=""
for u in https://www.cloudflare.com https://www.google.com https://www.microsoft.com; do
  D="$(curl -sI -m 5 "$u" 2>/dev/null | tr -d '\r' | sed -n 's/^[Dd]ate: *//p' | head -1)"
  [ -n "$D" ] && RIF="$(date -u -d "$D" +%s 2>/dev/null)" && [ -n "$RIF" ] && { FONTE="$u"; break; }
  RIF=""
done
if [ -z "$RIF" ]; then
  echo "    AVVISO: nessun riferimento orario raggiungibile; controlla l'ora a mano: $(date '+%d/%m/%Y %H:%M:%S %Z')" >&2
else
  SCARTO=$(( $(date -u +%s) - RIF ))
  if [ "${SCARTO#-}" -gt "$TOLL" ]; then
    echo "STOP: l'orologio di sistema e' sbagliato di ${SCARTO} s rispetto a $FONTE" >&2
    echo "      sistema:     $(date -u '+%d/%m/%Y %H:%M:%S') UTC" >&2
    echo "      riferimento: $(date -u -d "@$RIF" '+%d/%m/%Y %H:%M:%S') UTC" >&2
    echo "      Sotto WSL si corregge di solito con: sudo hwclock -s   (oppure 'wsl --shutdown' da Windows)." >&2
    echo "      Se la rete locale era gia' avviata, fermala e riavviala dopo la correzione: icp network stop" >&2
    exit 1
  fi
  echo "    ok (scarto ${SCARTO} s rispetto a $FONTE)"
fi

echo "1/4 Rete locale"
# `icp network status` legge il descrittore salvato: dopo uno spegnimento del PC risponde anche se il
# replica non gira. Si controlla quindi l'endpoint di stato.
api_url() { icp network status 2>/dev/null | sed -n 's|^Api Url: *||p'; }
attiva() { local u; u="$(api_url)"; [ -n "$u" ] && curl -sf -m 5 -o /dev/null "${u%/}/api/v2/status"; }
attiva || icp network start -d
attiva || { echo "STOP: la rete locale non risponde" >&2; exit 1; }
api_url | grep -qE '^http://(127\.0\.0\.1|localhost):' || { echo "STOP: la rete non e' locale" >&2; exit 1; }

P="$(icp identity principal --identity "$ID_DEMO" 2>/dev/null)" || {
  echo "STOP: manca l'identita' $ID_DEMO. Creala con: icp identity new $ID_DEMO --storage plaintext" >&2; exit 1; }
echo "    controller della demo: $ID_DEMO ($P)"

echo "2/4 Wasm verificato del registro"
mkdir -p -m 700 "$TMP"
H="$(bash scripts/build_verificabile.sh --solo-hash --salva "$WASM" | tail -1)"
[[ "$H" =~ ^[0-9a-f]{64}$ ]] || { echo "STOP: build non riuscita" >&2; exit 1; }
echo "    hash $H"

echo "3/4 Registro demo"
ID=""
if [ -f "$REG_FILE" ]; then
  ID="$(cat "$REG_FILE")"
  # Dopo un riavvio della rete il canister puo' non esistere piu', o lo stesso ID puo' essere di un altro.
  if ! STATO="$(icp canister status "$ID" -n local --identity "$ID_DEMO" 2>&1)" \
     || ! echo "$STATO" | sed -n 's/.*controller: *//p' | grep -qxF "$P"; then
    echo "    $ID non esiste piu' o non e' della demo: ne creo uno nuovo"; ID=""
  fi
fi
if [ -z "$ID" ]; then
  ID="$(icp canister create --detached -q --controller "$P" -n local --identity "$ID_DEMO" | tail -1)"
  [[ "$ID" =~ ^[a-z0-9]{5}(-[a-z0-9]{1,5})+$ ]] || { echo "STOP: creazione del registro demo non riuscita: $ID" >&2; exit 1; }
  icp canister install "$ID" --wasm "$WASM" --mode install -y -n local --identity "$ID_DEMO"
  mkdir -p demo/.locale
  echo "$ID" > "$REG_FILE"
  echo "    creato $ID"
else
  echo "    esistente $ID"
fi
M="$(icp canister status "$ID" -n local --identity "$ID_DEMO" | sed -n 's/.*[Mm]odule hash: *0x\([0-9a-fA-F]*\).*/\1/p')"
[ "$M" = "$H" ] || { echo "STOP: il registro demo non esegue il Wasm verificato ($M)" >&2; exit 1; }
echo "    esegue il Wasm verificato"
# Principal dei browser di prova da riabilitare a ogni avvio (uno per riga; file escluso da git).
if [ -f demo/.locale/autorizzati.txt ]; then
  while read -r PB; do
    [[ "$PB" =~ ^[a-z0-9]{5}(-[a-z0-9]{1,5})+$ ]] || continue
    R="$(icp canister call "$ID" autorizza "(principal \"$PB\")" -n local --identity "$ID_DEMO" 2>&1)"
    echo "$R" | grep -q "variant { ok }" && echo "    autorizzato $PB" || echo "    AVVISO: $PB non autorizzato: $R"
  done < demo/.locale/autorizzati.txt
fi

echo "4/4 Interfaccia (static-site sito-demo)"
icp deploy sito-demo -e local --identity "$ID_DEMO"
DEMO_ID="$(icp canister status sito-demo -e local --id-only --identity "$ID_DEMO" | tail -1)"
PORTA="$(icp network status | sed -n 's|^Gateway Url: http://[^:]*:\([0-9]*\).*|\1|p')"

echo
# Indirizzo con il nome: non cambia se la rete ricrea il canister con un altro ID (l'origine conta per II).
echo "DEMO PRONTA: http://sito-demo.local.localhost:${PORTA:-8000}/"
echo "  (ID del canister: $DEMO_ID; usa sempre l'indirizzo con il nome)"
echo "Registro demo: $ID"
echo "Per abilitare l'identita' di prova di un browser (principal mostrato nella pagina):"
echo "  icp canister call $ID autorizza '(principal \"<principal>\")' -n local --identity $ID_DEMO"

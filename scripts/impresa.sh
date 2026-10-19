#!/usr/bin/env bash
# Fabbrica (versione script) dei canister per impresa cliente.
# Ogni impresa ha il SUO canister, con lo stesso Wasm verificato di questo repository (stesso hash).
#
#   bash scripts/impresa.sh crea --etichetta <nome-interno> [--rete ic] [--subnet <id-subnet>]
#   bash scripts/impresa.sh elenco
#   bash scripts/impresa.sh aggiorna [--rete ic]      upgrade di TUTTE le imprese della rete, uno alla volta, con snapshot
#   bash scripts/impresa.sh chiudi --etichetta <nome> [--rete ic]   esporta le prove, poi ferma ed ELIMINA il canister
#
# - Controller: SOLO cybervault-prod (il cliente non e' mai controller).
# - Freezing threshold 90 giorni gia' alla creazione.
# - L'etichetta dell'impresa resta SOLO nel registro privato locale ~/cybervault-registro (mai on-chain, mai su git).
# - aggiorna: in locale un canister del registro che non esiste piu' o di cui cybervault-prod non e'
#   controller (rete riavviata, ID riassegnato) viene saltato con un AVVISO; con --rete ic e' un errore
#   bloccante, come ogni stato non leggibile. Il controllo avviene prima di stop/snapshot/upgrade.
set -euo pipefail
cd "$(dirname "$0")/.."
ID_PROD="cybervault-prod"
REG_DIR="${CYBERVAULT_REGISTRO:-$HOME/cybervault-registro}"; REG="$REG_DIR/imprese.tsv"   # variabile solo per i test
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
  aggiorna)
    [ -f "$REG" ] || { echo "nessuna impresa registrata" >&2; exit 1; }
    WASM="$REG_DIR/notarizzazione-$(git rev-parse --short HEAD).wasm"
    echo "Build verificata del Wasm"
    H="$(bash scripts/build_verificabile.sh --solo-hash --salva "$WASM" | tail -1)"
    [[ "$H" =~ ^[0-9a-f]{64}$ ]] || { echo "build non riuscita" >&2; exit 1; }
    echo "  nuovo hash $H"
    # Principal da `identity list`: non carica la chiave, quindi nessuna password.
    P_PROD="$(icp identity list 2>/dev/null </dev/null | sed 's/^[* ]*//' | awk -v n="$ID_PROD" '$1==n{print $2}')"
    [[ "$P_PROD" =~ ^[a-z0-9]{5}(-[a-z0-9]{1,5})+$ ]] || { echo "STOP: principal di $ID_PROD non trovato" >&2; exit 1; }
    awk -F'\t' -v r="$NOME_RETE" '$2==r && $6!="chiusa"{print $3"\t"$4}' "$REG" | while IFS=$'\t' read -r ET ID; do
      if ! STATO="$(icp canister status "$ID" "${RETE[@]}" 2>&1 </dev/null)"; then
        # In locale la rete puo' essere stata riavviata (stato perso): il canister si salta con un avviso.
        # Su mainnet un canister del registro che non esiste e' sempre un errore bloccante.
        if echo "$STATO" | grep -qF "Canister $ID was not found" && [ "$NOME_RETE" = "locale" ]; then
          echo "AVVISO: $ET ($ID) non esiste piu' sulla rete locale (rete riavviata?): saltata"; continue
        fi
        echo "STOP: stato di $ET ($ID) non leggibile su $NOME_RETE, nessun upgrade: $(echo "$STATO" | head -1)" >&2; exit 1
      fi
      # Prima di stop/snapshot/upgrade: il canister deve essere nostro (cybervault-prod tra i controller).
      # In locale, dopo un riavvio della rete, lo stesso ID puo' essere stato dato a un altro canister.
      if ! echo "$STATO" | sed -n 's/.*controller: *//p' | grep -qxF "$P_PROD"; then
        if [ "$NOME_RETE" = "locale" ]; then
          echo "AVVISO: $ET ($ID): $ID_PROD non e' controller (ID riassegnato dopo un riavvio?): saltata"; continue
        fi
        echo "STOP: $ET ($ID): $ID_PROD non e' controller su $NOME_RETE, nessun upgrade" >&2; exit 1
      fi
      ATT="$(echo "$STATO" | sed -n 's/.*[Mm]odule hash: *0x\([0-9a-fA-F]*\).*/\1/p')"
      if [ "$ATT" = "$H" ]; then echo "== $ET ($ID): gia' aggiornata"; continue; fi
      echo "== $ET ($ID): da ${ATT:0:12} a ${H:0:12} - 4 password di $ID_PROD (stop, snapshot, start, upgrade)"
      icp canister stop "$ID" "${RETE[@]}" --identity "$ID_PROD" </dev/tty
      SNAP="$(icp canister snapshot create "$ID" "${RETE[@]}" --identity "$ID_PROD" </dev/tty | grep -oE 'snapshot [0-9a-f]+' | head -1 | cut -d' ' -f2)"
      icp canister start "$ID" "${RETE[@]}" --identity "$ID_PROD" </dev/tty
      [ -n "$SNAP" ] || { echo "STOP: snapshot non creato per $ET, nessun upgrade fatto" >&2; exit 1; }
      echo "   snapshot $SNAP"
      icp canister install "$ID" --wasm "$WASM" --mode upgrade "${RETE[@]}" --identity "$ID_PROD" </dev/tty
      NUOVO="$(icp canister status "$ID" "${RETE[@]}" 2>/dev/null </dev/null | sed -n 's/.*[Mm]odule hash: *0x\([0-9a-fA-F]*\).*/\1/p')"
      if [ "$NUOVO" != "$H" ]; then
        echo "STOP: $ET non esegue il nuovo Wasm. Ripristino: stop, 'icp canister snapshot restore $ID $SNAP', start" >&2; exit 1
      fi
      node scripts/verifica.mjs --canister "$ID" </dev/null || { echo "STOP: verifica fallita per $ET (snapshot $SNAP)" >&2; exit 1; }
      awk -F'\t' -v OFS='\t' -v id="$ID" -v h="$H" '$4==id{$5=h}1' "$REG" > "$REG.tmp" && mv "$REG.tmp" "$REG" && chmod 600 "$REG"
      echo "   AGGIORNATA: $ET esegue $H (snapshot di sicurezza $SNAP)"
    done
    ;;
  chiudi)
    [ -f "$REG" ] || { echo "nessuna impresa registrata" >&2; exit 1; }
    ID="$(awk -F'\t' -v e="$ETICHETTA" -v r="$NOME_RETE" '$3==e && $2==r && $6!="chiusa"{print $4}' "$REG")"
    [ -n "$ID" ] || { echo "impresa non trovata (o gia' chiusa): $ETICHETTA" >&2; exit 1; }
    EXP="$REG_DIR/export-$ETICHETTA-$(date -u +%Y%m%dT%H%M%SZ).json"
    echo "1/4 Esporto il registro dell'impresa"
    node scripts/esporta.mjs esporta --canister "$ID" --out "$EXP" $([ "$NOME_RETE" = mainnet ] && echo --rete ic)
    echo "2/4 Verifico l'esportazione OFFLINE"
    node scripts/esporta.mjs verifica "$EXP" | tee "$EXP.verifica.txt"
    grep -q "EXPORT VALIDO" "$EXP.verifica.txt" || { echo "STOP: esportazione non valida, nessuna eliminazione" >&2; exit 1; }
    chmod 600 "$EXP" "$EXP.verifica.txt"
    echo
    echo "ATTENZIONE: il canister $ID ($ETICHETTA, $NOME_RETE) sta per essere ELIMINATO. Non si torna indietro."
    echo "L'esportazione verificata e' in: $EXP (da consegnare all'impresa)"
    read -r -p "Per confermare scrivi l'etichetta dell'impresa: " CONF </dev/tty
    [ "$CONF" = "$ETICHETTA" ] || { echo "Annullato: nessuna eliminazione." >&2; exit 1; }
    echo "3/4 Fermo il canister - password di $ID_PROD"
    icp canister stop "$ID" "${RETE[@]}" --identity "$ID_PROD"
    echo "4/4 Elimino il canister - password di $ID_PROD"
    icp canister delete "$ID" "${RETE[@]}" --identity "$ID_PROD"
    awk -F'\t' -v OFS='\t' -v id="$ID" '$4==id{$6="chiusa"}1' "$REG" > "$REG.tmp" && mv "$REG.tmp" "$REG" && chmod 600 "$REG"
    echo "CHIUSA: impresa '$ETICHETTA', canister $ID eliminato. Prove conservate in $EXP"
    ;;
  elenco)
    if [ -f "$REG" ]; then column -t -s $'\t' "$REG"; else echo "nessuna impresa registrata"; fi
    ;;
  *)
    echo "Uso: bash scripts/impresa.sh crea --etichetta <nome> [--rete ic] [--subnet <id>] | elenco | aggiorna [--rete ic] | chiudi --etichetta <nome> [--rete ic]" >&2; exit 2 ;;
esac

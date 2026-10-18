#!/usr/bin/env python3
"""Crea un "pacchetto di prova" per un documento notarizzato.

Uso: python3 scripts/pacchetto_prova.py <file> [<ricevuta>]
Crea la cartella <file>.prova/ con:
  - documento (copia), ricevuta.json (CONTIENE IL SALT)
  - evento.txt, testa_certificata.txt, catena_eventi.txt (risposte grezze del canister)
  - esito_verifiche.txt (notarizza verifica + verifica_catena)
  - verifica_catena.py, notarizza.py (strumenti per ripetere le verifiche)
  - ISTRUZIONI.txt
Da consegnare solo a chi deve verificare (avvocato, CTU, controparte):
contiene il salt, quindi permette di collegare documento e registrazione.
"""
import datetime, hashlib, json, os, shutil, subprocess, sys

QUI = os.path.dirname(os.path.abspath(__file__))
CAN = os.environ.get("CANISTER", "notarizzazione")

def icp(*args):
    r = subprocess.run(["icp", "canister", "call", CAN, *args, "--identity", "anonymous"],
                       capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit("Errore icp: " + r.stderr.strip())
    return r.stdout

def esegui(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    return "$ " + " ".join(os.path.basename(c) if i == 1 else c for i, c in enumerate(cmd)) + "\n" + (r.stdout + r.stderr).strip() + "\n"

def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    doc = sys.argv[1]
    ric = sys.argv[2] if len(sys.argv) > 2 else doc + ".ricevuta.json"
    with open(ric) as f:
        r = json.load(f)
    dest = doc + ".prova"
    if os.path.exists(dest):
        sys.exit(f"Esiste gia' {dest}: non lo sovrascrivo")
    os.makedirs(dest, mode=0o700)

    shutil.copy2(doc, os.path.join(dest, os.path.basename(doc)))
    shutil.copy2(ric, os.path.join(dest, "ricevuta.json"))
    for s in ("verifica_catena.py", "notarizza.py"):
        shutil.copy2(os.path.join(QUI, s), os.path.join(dest, s))

    with open(os.path.join(dest, "evento.txt"), "w") as f:
        f.write(icp("evento", f"({r['id']})"))
    with open(os.path.join(dest, "testa_certificata.txt"), "w") as f:
        f.write(icp("testa_certificata", "()", "--query"))
    testa = icp("testa_catena", "()")
    n = int(testa.split("lunghezza = ")[1].split(" ")[0].replace("_", ""))
    with open(os.path.join(dest, "catena_eventi.txt"), "w") as f:
        f.write(testa)
        for da in range(0, n, 100):
            f.write(f"\n### eventi da {da}\n" + icp("eventi_pagina", f"({da} : nat, 100 : nat)"))

    esiti = esegui([sys.executable, os.path.join(QUI, "notarizza.py"), "verifica", doc, ric])
    esiti += esegui([sys.executable, os.path.join(QUI, "verifica_catena.py"), CAN])
    with open(os.path.join(dest, "esito_verifiche.txt"), "w") as f:
        f.write(esiti)

    with open(doc, "rb") as f:
        sha_doc = hashlib.sha256(f.read()).hexdigest()
    ora = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    ts = datetime.datetime.fromtimestamp(r["timestamp_ns"] / 1e9, datetime.timezone.utc).isoformat(timespec="seconds")
    istr = f"""PACCHETTO DI PROVA - Cybervault / Notarizzazione
Generato: {ora} (UTC) - canister: {CAN}

DOCUMENTO: {os.path.basename(doc)}
  SHA-256 del documento (senza salt): {sha_doc}
REGISTRAZIONE: evento {r['id']}, data/ora della rete: {ts} UTC ({r['timestamp_ns']} ns)
  commitment registrato C: {r['impronta']}
  entryHash dell'evento: {r['entryHash']}

COSA PROVA
Che un documento identico a quello allegato esisteva al piu' tardi alla data
indicata, secondo il registro del canister. E' una validazione temporale
elettronica NON qualificata (art. 41, par. 1, Reg. UE 910/2014): ammissibile
come prova, valutata liberamente dal giudice. Non prova chi e' l'autore.

COME VERIFICARE (chiunque, con Python 3)
1. Commitment: C = SHA-256( salt || documento ), salt esadecimale in ricevuta.json.
   Esempio: python3 -c "import hashlib,json;r=json.load(open('ricevuta.json'));
   print(hashlib.sha256(bytes.fromhex(r['salt'])+open('{os.path.basename(doc)}','rb').read()).hexdigest()==r['impronta'])"
2. Catena (formula NT1): per ogni evento i
   entryHash_i = SHA-256( entryHash_(i-1) || utf8("NT1|" id "|" timestamp "|" tipo "|" rif "|" impronta) )
   con entryHash_(-1) vuoto, tipo R=registrata V=revocata, rif "-" se assente.
   I dati di tutti gli eventi sono in catena_eventi.txt; verifica_catena.py la
   ricalcola interrogando il canister.
3. Certificato: testa_certificata.txt contiene la testa della catena e il
   certificato della subnet Internet Computer al momento dell'esportazione.
   Nota: le librerie di verifica controllano per default che il certificato sia
   recente (circa 5 minuti); per un certificato archiviato la verifica della
   firma va eseguita disattivando il controllo di freschezza.

ATTENZIONE
ricevuta.json contiene il salt segreto: consegnare il pacchetto solo a chi deve
verificare. Esiti delle verifiche al momento dell'esportazione: esito_verifiche.txt.
"""
    with open(os.path.join(dest, "ISTRUZIONI.txt"), "w") as f:
        f.write(istr)
    print(f"PACCHETTO CREATO: {dest}")
    print(esiti)

if __name__ == "__main__":
    main()

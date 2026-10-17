#!/usr/bin/env python3
"""Notarizzazione con impronta salata (commitment), lato client.

Il documento e il segreto (salt) non lasciano mai il tuo computer:
on-chain va solo C = SHA-256(salt || documento), con salt casuale di 32 byte.

Uso:
  python3 scripts/notarizza.py registra  <file>                 crea <file>.ricevuta.json
  python3 scripts/notarizza.py verifica  <file> [<ricevuta>]    ricalcola e controlla sul canister
Opzioni d'ambiente: CANISTER (default notarizzazione).

ATTENZIONE: la ricevuta contiene il salt. Conservala insieme al documento,
non pubblicarla. Senza salt non puoi piu' dimostrare la registrazione;
cancellare il salt (e chiamare cancella_autore) rende l'impronta non collegabile.
"""
import hashlib, json, os, re, secrets, subprocess, sys

CAN = os.environ.get("CANISTER", "notarizzazione")
VERSIONE = "NTC1"  # C = SHA-256(salt || documento), salt 32 byte

def icp(*args):
    r = subprocess.run(["icp", "canister", "call", CAN, *args], capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit("Errore icp: " + r.stderr.strip())
    return r.stdout

def blob(text, field):
    m = re.search(field + r' = (?:opt )?blob "((?:[^"\\]|\\.)*)"', text)
    if not m:
        return None
    s, out, i = m.group(1), bytearray(), 0
    esc = {"n": 10, "r": 13, "t": 9, "\\": 92, '"': 34, "'": 39}
    while i < len(s):
        if s[i] == "\\":
            n = s[i + 1]
            if n in esc:
                out.append(esc[n]); i += 2
            else:
                out.append(int(s[i + 1:i + 3], 16)); i += 3
        else:
            out.extend(s[i].encode()); i += 1
    return bytes(out)

def num(text, field):
    m = re.search(field + r" = (-?[0-9_]+)", text)
    return int(m.group(1).replace("_", "")) if m else None

def impronta(percorso, salt):
    h = hashlib.sha256(salt)
    with open(percorso, "rb") as f:
        for blocco in iter(lambda: f.read(1 << 20), b""):
            h.update(blocco)
    return h.hexdigest()

def registra(percorso):
    dest = percorso + ".ricevuta.json"
    if os.path.exists(dest):
        sys.exit(f"Esiste gia' {dest}: non lo sovrascrivo")
    salt = secrets.token_bytes(32)
    c = impronta(percorso, salt)
    out = icp("registra_impronta", f'("{c}")')
    if "ok = record" not in out:
        sys.exit("Registrazione rifiutata:\n" + out)
    ric = {
        "versione": VERSIONE,
        "documento": os.path.basename(percorso),
        "salt": salt.hex(),
        "impronta": c,
        "id": num(out, "id"),
        "timestamp_ns": num(out, "timestamp"),
        "entryHash": blob(out, "entryHash").hex(),
        "canister": CAN,
    }
    fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(ric, f, indent=2)
    print(f"REGISTRATO: evento {ric['id']}, impronta {c}")
    print(f"Ricevuta (contiene il segreto, conservala): {dest}")

def verifica(percorso, ricevuta=None):
    ricevuta = ricevuta or percorso + ".ricevuta.json"
    with open(ricevuta) as f:
        ric = json.load(f)
    if ric.get("versione") != VERSIONE:
        sys.exit("Versione ricevuta non supportata: " + str(ric.get("versione")))
    c = impronta(percorso, bytes.fromhex(ric["salt"]))
    if c != ric["impronta"]:
        sys.exit("NON VALIDO: il documento non corrisponde alla ricevuta (modificato o salt errato)")
    out = icp("verifica_impronta", f'("{c}")', "--identity", "anonymous")
    if "opt record" not in out:
        sys.exit("NON VALIDO: impronta non presente sul canister")
    if num(out, "id") != ric["id"] or blob(out, "entryHash").hex() != ric["entryHash"]:
        sys.exit("NON VALIDO: il registro non corrisponde alla ricevuta")
    stato = "REVOCATA" if "revocata" in out else "ATTIVA"
    print(f"VALIDO: documento registrato all'evento {ric['id']}, timestamp {ric['timestamp_ns']} ns, stato {stato}")

if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "registra":
        registra(sys.argv[2])
    elif len(sys.argv) >= 3 and sys.argv[1] == "verifica":
        verifica(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
    else:
        sys.exit(__doc__)

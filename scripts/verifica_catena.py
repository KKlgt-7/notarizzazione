#!/usr/bin/env python3
"""Ricalcola la catena NT1 fuori dal canister e la confronta con quella pubblicata.

Uso: python3 scripts/verifica_catena.py [nome_canister]
Formula NT1: SHA-256( prevHash || utf8("NT1|" id "|" timestamp "|" tipo "|" rif "|" impronta) )
tipo: R = registrata, V = revocata; rif: "-" se assente.
Scarica gli eventi a pagine di 100 (query eventi_pagina).
"""
import hashlib, re, subprocess, sys

CAN = sys.argv[1] if len(sys.argv) > 1 else "notarizzazione"
PAGINA = 100

def call(method, args):
    r = subprocess.run(["icp", "canister", "call", CAN, method, args, "--identity", "anonymous"],
                       capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit(f"Errore chiamando {method}: {r.stderr.strip()}")
    return r.stdout

def blob(text, field):
    m = re.search(field + r' = (?:opt )?blob "((?:[^"\\]|\\.)*)"', text)
    if not m:
        sys.exit(f"Campo {field} non trovato")
    s, out, i = m.group(1), bytearray(), 0
    esc = {"n": 10, "r": 13, "t": 9, "\\": 92, '"': 34, "'": 39}
    while i < len(s):
        c = s[i]
        if c == "\\":
            n = s[i + 1]
            if n in esc:
                out.append(esc[n]); i += 2
            else:
                out.append(int(s[i + 1:i + 3], 16)); i += 3
        else:
            out.extend(c.encode()); i += 1
    return bytes(out)

def num(text, field):
    m = re.search(field + r" = (-?[0-9_]+)", text)
    if not m:
        sys.exit(f"Campo {field} non trovato")
    return int(m.group(1).replace("_", ""))

def records(text):
    return [p for p in re.split(r"\brecord \{", text)[1:]]

testa = call("testa_catena", "()")
n, testa_hash = num(testa, "lunghezza"), blob(testa, "entryHash")
prev, atteso_id = b"", 0
while atteso_id < n:
    pagina = records(call("eventi_pagina", f"({atteso_id} : nat, {PAGINA} : nat)"))
    if not pagina:
        sys.exit(f"CATENA NON VALIDA: eventi mancanti dall'id {atteso_id}")
    for e in pagina:
        i = num(e, "id")
        if i != atteso_id:
            sys.exit(f"CATENA NON VALIDA: atteso evento {atteso_id}, ricevuto {i}")
        tipo = "R" if "registrata" in e else "V"
        m = re.search(r"rif = opt \(?([0-9_]+)", e)
        rif = m.group(1).replace("_", "") if m else "-"
        imp = re.search(r'impronta = "([0-9a-f]{64})"', e).group(1)
        corpo = f"NT1|{i}|{num(e, 'timestamp')}|{tipo}|{rif}|{imp}"
        atteso = hashlib.sha256(prev + corpo.encode()).digest()
        if blob(e, "prevHash") != prev or blob(e, "entryHash") != atteso:
            sys.exit(f"CATENA NON VALIDA all'evento {i}")
        prev = atteso
        atteso_id += 1
if prev != testa_hash:
    sys.exit("CATENA NON VALIDA: la testa non corrisponde all'ultimo evento")
print(f"CATENA OK: {n} eventi, testa {prev.hex()}")

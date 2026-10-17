#!/usr/bin/env python3
"""Ricalcola la catena NT1 fuori dal canister e la confronta con quella pubblicata.

Uso: python3 scripts/verifica_catena.py [nome_canister]
Formula NT1: SHA-256( prevHash || utf8("NT1|" id "|" timestamp "|" tipo "|" rif "|" impronta) )
tipo: R = registrata, V = revocata; rif: "-" se assente.
"""
import hashlib, re, subprocess, sys

CAN = sys.argv[1] if len(sys.argv) > 1 else "notarizzazione"

def call(method, args):
    r = subprocess.run(["icp", "canister", "call", CAN, method, args, "--identity", "anonymous"],
                       capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit(f"Errore chiamando {method}: {r.stderr.strip()}")
    return r.stdout

def blob(text, field):
    m = re.search(field + r' = blob "((?:[^"\\]|\\.)*)"', text)
    if not m:
        sys.exit(f"Campo {field} non trovato")
    s, out, i = m.group(1), bytearray(), 0
    while i < len(s):
        c = s[i]
        if c == "\\":
            n = s[i + 1]
            esc = {"n": 10, "r": 13, "t": 9, "\\": 92, '"': 34, "'": 39}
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

testa = call("testa_catena", "()")
n, testa_hash = num(testa, "lunghezza"), blob(testa, "entryHash")
prev = b""
for i in range(n):
    e = call("evento", f"({i})")
    tipo = "R" if "registrata" in e else "V"
    m = re.search(r"rif = opt \(?([0-9_]+)", e)
    rif = m.group(1).replace("_", "") if m else "-"
    imp = re.search(r'impronta = "([0-9a-f]{64})"', e).group(1)
    corpo = f"NT1|{num(e, 'id')}|{num(e, 'timestamp')}|{tipo}|{rif}|{imp}"
    atteso = hashlib.sha256(prev + corpo.encode()).digest()
    if blob(e, "prevHash") != prev or blob(e, "entryHash") != atteso:
        sys.exit(f"CATENA NON VALIDA all'evento {i}")
    prev = atteso
if prev != testa_hash:
    sys.exit("CATENA NON VALIDA: la testa non corrisponde all'ultimo evento")
print(f"CATENA OK: {n} eventi, testa {prev.hex()}")

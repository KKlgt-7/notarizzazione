#!/usr/bin/env python3
"""Controllo di salute del canister: cicli, autonomia, impostazioni di sicurezza.

Uso: python3 scripts/cicli.py [--rete ic] [--identity cybervault-prod] [--canister notarizzazione]
                              [--avviso-giorni 180] [--minimo-giorni 90] [--file-status FILE]
Esce con codice 1 se serve agire (ricarica o impostazione sbagliata), 0 se tutto e' in regola.
Nota: lo stato e' visibile solo ai controller, quindi serve l'identita' di un controller.
Il consumo usato e' quello a riposo ("Idle cycles burned per day"): le chiamate consumano in piu'.
"""
import argparse, re, subprocess, sys

ap = argparse.ArgumentParser()
ap.add_argument("--rete", choices=["ic"])
ap.add_argument("--identity", default="cybervault-prod")
ap.add_argument("--canister", default="notarizzazione")
ap.add_argument("--avviso-giorni", type=int, default=180)
ap.add_argument("--minimo-giorni", type=int, default=90)
ap.add_argument("--file-status", help="analizza un output gia' salvato (per prove)")
a = ap.parse_args()

if a.file_status:
    testo = open(a.file_status, encoding="utf-8").read()
else:
    cmd = ["icp", "canister", "status", a.canister, "--identity", a.identity] + (["-e", "ic"] if a.rete else [])
    r = subprocess.run(cmd, stdout=subprocess.PIPE, text=True)  # la password si chiede sul terminale
    if r.returncode != 0:
        sys.exit("ERRORE: icp canister status non riuscito (identita' non controller?)")
    testo = r.stdout

def campo(nome):
    m = re.search(rf"^\s*{re.escape(nome)}:\s*(.+?)\s*$", testo, re.M)
    return m.group(1) if m else None

def numero(nome):
    v = campo(nome)
    if v is None or not re.fullmatch(r"[\d_]+", v):
        sys.exit(f"ERRORE: campo '{nome}' mancante o non numerico")
    return int(v.replace("_", ""))

cicli = numero("Cycles")
consumo = numero("Idle cycles burned per day")
soglia_s = numero("Freezing threshold")
memoria = numero("Memory size")
soglia_g = soglia_s / 86400
controller = re.findall(r"^\s*controller:\s*(\S+)", testo, re.M)

problemi, avvisi = [], []
T = lambda x: f"{x / 1e12:.3f} T"
print(f"Canister:              {a.canister}{' (mainnet)' if a.rete else ' (locale)'}")
print(f"Stato:                 {campo('Status')}")
print(f"Cicli:                 {T(cicli)}")
print(f"Consumo a riposo:      {consumo / 1e9:.2f} miliardi di cicli/giorno")
print(f"Memoria:               {memoria / 1e6:.1f} MB")
print(f"Freezing threshold:    {soglia_g:.0f} giorni")
if consumo > 0:
    totale = cicli / consumo
    congelamento = totale - soglia_g
    print(f"Autonomia:             {totale:.0f} giorni a riposo, congelamento tra ~{congelamento:.0f} giorni")
    if congelamento < a.minimo_giorni:
        problemi.append(f"RICARICA ORA: congelamento tra ~{congelamento:.0f} giorni (< {a.minimo_giorni})")
    elif congelamento < a.avviso_giorni:
        avvisi.append(f"ricarica consigliata: congelamento tra ~{congelamento:.0f} giorni (< {a.avviso_giorni})")
print(f"Controller:            {len(controller)} -> {', '.join(controller) or '?'}")

if campo("Status") != "Running": problemi.append(f"canister non in esecuzione ({campo('Status')})")
if soglia_s < 7_776_000: problemi.append("freezing threshold sotto i 90 giorni")
for v in ("Log visibility", "Snapshot visibility", "Status visibility"):
    if campo(v) != "Controllers": problemi.append(f"{v} = {campo(v)} (atteso: Controllers)")
if len(controller) < 2: avvisi.append("un solo controller: aggiungere il controller di riserva prima dei clienti reali")

for x in avvisi: print("AVVISO:", x)
for x in problemi: print("PROBLEMA:", x)
print("SALUTE OK" if not problemi else "SERVE INTERVENIRE")
sys.exit(1 if problemi else 0)

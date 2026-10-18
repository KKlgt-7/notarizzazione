# Porta CertTree/MerkleTree/Dyadic di nomeata/ic-certification (commit 443a340, Apache-2.0)
# da mo:base a mo:core, per moc 2.x. Uso: python3 porta.py <clone> <destinazione>
import re, sys
from pathlib import Path
src, out = Path(sys.argv[1]) / "src", Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
HDR = ("// Porting a mo:core (moc 2.x) di `ic-certification` di Joachim Breitner\n"
       "// (https://github.com/nomeata/ic-certification, commit 443a340), licenza Apache-2.0.\n"
       "// Modifiche (Cybervault, 2026): import da mo:base a mo:core, Buffer/Stack -> List,\n"
       "// SHA-256 incrementale con mo:sha2 0.2.x. Logica e formato del witness invariati.\n"
       "// I tipi di questo modulo sono nello stato stabile del canister: NON modificarli.\n"
       "// Licenza: vedi LICENSE-ic-certification in questa cartella.\n\n")
def rep(s, a, b, n=None):
    c = s.count(a)
    if c == 0 or (n is not None and c != n):
        sys.exit(f"STOP: testo atteso non trovato ({c}x): {a[:60]}")
    return s.replace(a, b)

s = (src / "Dyadic.mo").read_text()
s = rep(s, 'import Nat "mo:base/Nat";\nimport Nat8 "mo:base/Nat8";\nimport Array "mo:base/Array";\n',
           'import Nat "mo:core/Nat";\nimport Nat8 "mo:core/Nat8";\nimport Array "mo:core/Array";\n')
s = rep(s, 'Array.thaw<Nat8>(p)', 'Array.toVarArray<Nat8>(p)')
s = rep(s, 'Array.freeze(a)', 'Array.fromVarArray(a)')
(out / "Dyadic.mo").write_text(HDR + s)

s = (src / "MerkleTree.mo").read_text()
s = rep(s, 'import Iter "mo:base/Iter";\nimport Debug "mo:base/Debug";\nimport Blob "mo:base/Blob";\n'
           'import Buffer "mo:base/Buffer";\nimport Stack "mo:base/Stack";\nimport Nat8 "mo:base/Nat8";\n',
           'import Iter "mo:core/Iter";\nimport Debug "mo:core/Debug";\nimport Runtime "mo:core/Runtime";\n'
           'import Blob "mo:core/Blob";\nimport List "mo:core/List";\nimport Nat8 "mo:core/Nat8";\n')
s = rep(s, 'let d = SHA256.Digest(#sha256);', 'let d = SHA256.new(#sha256);', 2)
s = rep(s, 'let stack = Stack.Stack<T>();', 'let stack = List.empty<T>();')
s = rep(s, 'stack.push(', 'stack.add(')
s = rep(s, 'stack.pop()', 'stack.removeLast()')
s = rep(s, 'Buffer.Buffer<(Key, RawTree)>(10)', 'List.empty<(Key, RawTree)>()')
s = rep(s, 'Buffer.Buffer<(Key, RawTree)>', 'List.List<(Key, RawTree)>')
s = rep(s, 'Buffer.toArray(b)', 'List.toArray(b)')
s = rep(s, 'Buffer.Buffer<Nat8>(100)', 'List.empty<Nat8>()')
s = rep(s, 'Buffer.Buffer<Nat8>', 'List.List<Nat8>')
s = rep(s, 'Buffer.toArray(buf)', 'List.toArray(buf)')
s = re.sub(r'buf\.add\((0x[0-9A-Fa-f]+)\)', r'buf.add(\1 : Nat8)', s)
s = rep(s, 'Debug.trap(', 'Runtime.trap(')
if "mo:base" in s or "Buffer." in s or "Stack." in s: sys.exit("STOP: porting incompleto")
(out / "MerkleTree.mo").write_text(HDR + s)

s = (src / "CertTree.mo").read_text()
s = rep(s, 'import Iter "mo:base/Iter";\nimport CertifiedData "mo:base/CertifiedData";',
           'import Iter "mo:core/Iter";\nimport CertifiedData "mo:core/CertifiedData";')
(out / "CertTree.mo").write_text(HDR + s)
(out / "LICENSE-ic-certification").write_text((src.parent / "LICENSE").read_text())
print(f"porting completato in {out}: CertTree.mo, MerkleTree.mo, Dyadic.mo, LICENSE-ic-certification")

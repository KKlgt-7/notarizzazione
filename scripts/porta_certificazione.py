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
       "// v0.12: un solo Digest riusato per operazione (putWith/deleteWith, CertTree.Ops), nodi prefix\n"
       "// confrontati senza record temporanei (Dyadic.findIn), funzioni non deprecate.\n"
       "// Stessa radice e stessi witness: verificato con scripts/test_equivalenza.sh.\n"
       "// I tipi di questo modulo sono nello stato stabile del canister: NON modificarli.\n"
       "// Licenza: vedi LICENSE-ic-certification in questa cartella.\n\n")
def rep(s, a, b, n=None):
    c = s.count(a)
    if c == 0 or (n is not None and c != n):
        sys.exit(f"STOP: testo atteso non trovato ({c}x): {a[:60]}")
    return s.replace(a, b)
def sub(s, pat, b, n):
    s, c = re.subn(pat, b, s)
    if c != n:
        sys.exit(f"STOP: {pat} trovato {c} volte invece di {n}")
    return s

s = (src / "Dyadic.mo").read_text()
s = rep(s, 'import Nat "mo:base/Nat";\nimport Nat8 "mo:base/Nat8";\nimport Array "mo:base/Array";\n',
           'import Nat "mo:core/Nat";\nimport Nat8 "mo:core/Nat8";\nimport Array "mo:core/Array";\n')
s = rep(s, 'Array.thaw<Nat8>(p)', 'Array.toVarArray<Nat8>(p)')
s = rep(s, 'Array.freeze(a)', 'Array.fromVarArray(a)')
# v0.12 (Cybervault): findIn = find con l'intervallo passato come (prefix, len), per i nodi
# prefix del MerkleTree senza allocare il record singleton. Ricavata dal testo di `find`.
m = re.search(r'  public func find\(needle : Prefix, i : Interval\) : FindResult \{\n.*?\n  \};\n', s, re.S)
if not m: sys.exit("STOP: find non trovata")
f = m.group(0)
g = rep(f, 'public func find(needle : Prefix, i : Interval)',
           'public func findIn(needle : Prefix, ip : Prefix, il : IntervalLength)', 1)
g = rep(g, 'i.len', 'il', 11)
g = rep(g, 'i.prefix', 'ip', 5)
s = rep(s, f, f + '\n  /// Like `find`, with the interval unpacked (Cybervault v0.12).\n' + g, 1)
# v0.12 (Cybervault): zero avvisi di moc 2 (funzioni deprecate -> equivalenti di mo:core).
s = rep(s, 'import Array "mo:core/Array";\n', 'import Array "mo:core/Array";\nimport VarArray "mo:core/VarArray";\n', 1)
s = rep(s, 'Nat8.fromNat(i % 8)', '(i % 8).toNat8()', 1)
s = rep(s, 'Array.toVarArray<Nat8>(p)', 'p.toVarArray<Nat8>()', 1)
s = rep(s, 'Array.fromVarArray(a)', 'a.toArray()', 1)
s = sub(s, r'Nat8\.fromNat\((8 - Nat\.min\([^()]*, 8\))\)', r'((\1) : Nat).toNat8()', 2)
s = rep(s, 'Nat8.toNat(Nat8.bitcountLeadingZero(mb1 ^ mb2))', 'Nat8.bitcountLeadingZero(mb1 ^ mb2).toNat()', 4)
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

# v0.12 (Cybervault): un solo Digest SHA-256 per operazione, riusato con reset(), invece di
# uno nuovo per ogni hash. Le funzioni pubbliche restano; putWith/deleteWith ricevono il Digest
# dal chiamante (CertTree.Ops ne tiene uno). Stessi byte in ingresso a ogni hash.
s = rep(s, '  func h2(b1 : Blob, b2 : Blob) : Hash {\n    let d = SHA256.new(#sha256);\n',
           '  type Digest = SHA256.Digest;\n\n'
           '  func h2(d : Digest, b1 : Blob, b2 : Blob) : Hash {\n    d.reset();\n', 1)
s = rep(s, '  func h3(b1 : Blob, b2 : Blob, b3 : Blob) : Hash {\n    let d = SHA256.new(#sha256);\n',
           '  func h3(d : Digest, b1 : Blob, b2 : Blob, b3 : Blob) : Hash {\n    d.reset();\n', 1)
s = sub(s, r'\bh([23])\("', r'h\1(d, "', 3)
s = sub(s, r'\b(mkLeaf|mkLabel|mkPrefix|mkFork|putIter|deleteIter|modifyLabeledTree|modifyOT|modifyT'
           r'|modifyHere|modifyLeft|modifyRight|hashLeaf|hashLabeled|hashFork)\(', r'\1(d, ', 51)
s = sub(s, r'\bfunc (\w+)\(d, ', r'func \1(d : Digest, ', 15)
s = rep(s, '  public func put(t : Tree, ks : Path, v : Value) : Tree {\n    putIter(d, t, ks.vals(), v);\n  };\n',
           '  public func put(t : Tree, ks : Path, v : Value) : Tree {\n    putWith(SHA256.new(#sha256), t, ks, v);\n  };\n\n'
           '  /// Like `put`, reusing the caller\'s SHA-256 digest (Cybervault v0.12).\n'
           '  public func putWith(d : Digest, t : Tree, ks : Path, v : Value) : Tree {\n'
           '    putIter(d, t, ks.values(), v);\n  };\n', 1)
s = rep(s, '  public func delete(t : Tree, ks : Path) : Tree {\n    deleteIter(d, t, ks.vals());\n  };\n',
           '  public func delete(t : Tree, ks : Path) : Tree {\n    deleteWith(SHA256.new(#sha256), t, ks);\n  };\n\n'
           '  /// Like `delete`, reusing the caller\'s SHA-256 digest (Cybervault v0.12).\n'
           '  public func deleteWith(d : Digest, t : Tree, ks : Path) : Tree {\n'
           '    deleteIter(d, t, ks.values());\n  };\n', 1)
s = rep(s, '  public func reconstruct(w : Witness) : Hash {\n    switch (w) {\n',
           '  public func reconstruct(w : Witness) : Hash {\n    reconstructWith(SHA256.new(#sha256), w);\n  };\n\n'
           '  func reconstructWith(d : Digest, w : Witness) : Hash {\n    switch (w) {\n', 1)
s = rep(s, 'reconstruct w)', 'reconstructWith(d, w))', 1)
s = rep(s, 'hashFork(d, reconstruct(l), reconstruct(r))', 'hashFork(d, reconstructWith(d, l), reconstructWith(d, r))', 1)

# v0.12 (Cybervault): nell'inserimento, i nodi prefix si confrontano senza allocare il record
# singleton (Dyadic.findIn). Ricerca, nodi e hash identici.
s = rep(s, '  // Modification (in particular insertion)\n',
           '  // Modification (in particular insertion)\n\n'
           '  // Cybervault v0.12: like Dyadic.find(p, intervalT(t)), without allocating a singleton interval.\n'
           '  func findT(p : Prefix, t : T) : Dyadic.FindResult {\n'
           '    switch t {\n'
           '      case (#fork(f)) { Dyadic.find(p, f.interval) };\n'
           '      case (#prefix(l)) { Dyadic.findIn(p, l.prefix, l.prefix.size() * 8) };\n'
           '    };\n'
           '  };\n', 1)
s = rep(s, '  func modifyT(d : Digest, t : T, k : Key, p : Prefix, f : LabeledTree -> LabeledTree) : ?T {\n'
           '    switch (Dyadic.find(p, intervalT(t))) {\n',
           '  func modifyT(d : Digest, t : T, k : Key, p : Prefix, f : LabeledTree -> LabeledTree) : ?T {\n'
           '    switch (findT(p, t)) {\n', 1)

# v0.12 (Cybervault): zero avvisi di moc 2 (funzioni deprecate -> equivalenti di mo:core).
s = rep(s, 'import Nat8 "mo:core/Nat8";\n', 'import Nat8 "mo:core/Nat8";\nimport Nat "mo:core/Nat";\nimport Array "mo:core/Array";\n', 1)
s = rep(s, 'for (c in Blob.toArray(b).vals())', 'for (c in b.values())', 1)
s = rep(s, '.vals()', '.values()', 4)
s = rep(s, 'Blob.toArray(k)', 'k.toArray()', 3)
s = rep(s, 'List.toArray(b)', 'b.toArray()', 1)
s = rep(s, 'Nat8.fromNat(len)', 'len.toNat8()', 2)
s = rep(s, 'Blob.fromArray(List.toArray(buf))', 'buf.toArray().toBlob()', 1)
if "mo:base" in s or "Buffer." in s or "Stack." in s: sys.exit("STOP: porting incompleto")
(out / "MerkleTree.mo").write_text(HDR + s)

s = (src / "CertTree.mo").read_text()
s = rep(s, 'import Iter "mo:base/Iter";\nimport CertifiedData "mo:base/CertifiedData";',
           'import Iter "mo:core/Iter";\nimport CertifiedData "mo:core/CertifiedData";\nimport SHA256 "mo:sha2/Sha256";')
# v0.12 (Cybervault): Ops tiene un Digest (non e' nello Store, quindi fuori dallo stato stabile).
s = rep(s, '  public class Ops(ct : Store) {\n',
           '  public class Ops(ct : Store) {\n    let d = SHA256.new(#sha256);\n\n', 1)
s = rep(s, 'ct.tree := MerkleTree.put(ct.tree, ks, v);', 'ct.tree := MerkleTree.putWith(d, ct.tree, ks, v);', 1)
s = rep(s, 'ct.tree := MerkleTree.delete(ct.tree, ks);', 'ct.tree := MerkleTree.deleteWith(d, ct.tree, ks);', 1)
(out / "CertTree.mo").write_text(HDR + s)
(out / "LICENSE-ic-certification").write_text((src.parent / "LICENSE").read_text())
print(f"porting completato in {out}: CertTree.mo, MerkleTree.mo, Dyadic.mo, LICENSE-ic-certification")

// Banco di prova (solo rete locale): equivalenza e misura dell'allocazione tra
//   vecchia = src/certificazione e calcolaHash della v0.11.1 (estratti da git in .equivalenza/)
//   nuova   = src/certificazione e src/NT1.mo di questo commit, usati come in src/main.mo
// Lanciato da scripts/test_equivalenza.sh. Non fa parte del canister di produzione.

import Array "mo:core/Array";
import Char "mo:core/Char";
import Iter "mo:core/Iter";
import Nat "mo:core/Nat";
import Nat64 "mo:core/Nat64";
import Text "mo:core/Text";
import Prim "mo:prim";
import Rif "NT1Riferimento";
import CertVecchio "../../.equivalenza/vecchia/certificazione/CertTree";
import CertNuovo "../../src/certificazione/CertTree";
import NT1 "../../src/NT1";

actor Banco {

  type Tipo = Rif.Tipo;

  transient var vecchio = CertVecchio.Ops(CertVecchio.newStore());
  transient var nuovo = CertNuovo.Ops(CertNuovo.newStore());
  transient var nt1 = NT1.Hasher();
  transient var stato : Nat64 = 1;
  transient var n : Nat = 0; // eventi aggiunti
  transient var testa : Blob = "";
  transient var hashNt1 : Nat = 0; // casi NT1 confrontati

  // xorshift64*: deterministico dato il seme
  func casuale() : Nat64 {
    stato ^= stato >> 12;
    stato ^= stato << 25;
    stato ^= stato >> 27;
    stato *% 0x2545F4914F6CDD1D;
  };
  func sotto(m : Nat) : Nat { (casuale() % m.toNat64()).toNat() };
  func byteCasuali(k : Nat) : Blob {
    Array.tabulate<Nat8>(k, func(_) = (casuale() >> 56).toNat().toNat8()).toBlob();
  };
  func esaCasuale() : Text {
    let cifre = "0123456789abcdef".chars().toArray();
    var t = "";
    for (_ in Nat64.range(0, 64)) { t #= cifre[sotto(16)].toText() };
    t;
  };

  func be64(x : Nat) : Blob {
    let v = x.toNat64();
    Array.tabulate<Nat8>(8, func(i) = ((v >> (56 - 8 * i.toNat64())) & 0xff).toNat().toNat8()).toBlob();
  };
  let EVENTI : Blob = "eventi";
  func pathEvento(id : Nat) : [Blob] { [EVENTI, be64(id)] };
  let PATH_TESTA : [Blob] = ["testa"];
  let PATH_LUNGHEZZA : [Blob] = ["lunghezza"];

  // Come src/main.mo v0.11.1 (aggiungi + certificaTesta).
  func registraVecchio(id : Nat, h : Blob, conTesta : Bool) {
    vecchio.put(pathEvento(id), h);
    if (conTesta) {
      vecchio.put(PATH_TESTA, testa);
      vecchio.put(PATH_LUNGHEZZA, be64(n));
    };
  };

  // Come src/main.mo di questo commit.
  func registraNuovo(id : Nat, h : Blob, conTesta : Bool) {
    nuovo.put(pathEvento(id), h);
    if (conTesta) {
      nuovo.put(PATH_TESTA, testa);
      nuovo.put(PATH_LUNGHEZZA, be64(n));
    };
  };

  type Evento = { id : Nat; ts : Int; tipo : Tipo; rif : ?Nat; impronta : Text; prev : Blob };

  func eventoCasuale() : Evento {
    let ts : Int = switch (sotto(20)) {
      case 0 0;
      case 1 { -(sotto(1_000_000_000_000)) };
      case 2 { sotto(1000) };
      case 3 { (casuale() >> 1).toNat() }; // fino a 2^63
      case _ { 1_790_000_000_000_000_000 + sotto(100_000_000_000_000_000) };
    };
    let tipo : Tipo = if (sotto(4) == 0) #revocata else #registrata;
    let rif : ?Nat = if (tipo == #revocata and n > 0) ?sotto(n) else if (sotto(10) == 0) ?sotto(1_000_000_000) else null;
    { id = n; ts; tipo; rif; impronta = esaCasuale(); prev = testa };
  };

  var errori : Nat = 0;
  var primoErrore : Text = "";
  func errore(m : Text) {
    if (errori == 0) primoErrore := m;
    errori += 1;
  };

  func confronta(cosa : Text, a : Blob, b : Blob) {
    if (a != b) errore(cosa # " diverso all'evento " # n.toText());
  };

  func confrontaWitness(cosa : Text, paths : [[Blob]]) {
    let wv = vecchio.encodeWitness(vecchio.reveals(paths.values()));
    let wn = nuovo.encodeWitness(nuovo.reveals(paths.values()));
    confronta("witness " # cosa, wv, wn);
  };

  public func reset(seme : Nat64) : async () {
    vecchio := CertVecchio.Ops(CertVecchio.newStore());
    nuovo := CertNuovo.Ops(CertNuovo.newStore());
    nt1 := NT1.Hasher();
    stato := if (seme == 0) 1 else seme;
    n := 0;
    testa := "";
    hashNt1 := 0;
    errori := 0;
    primoErrore := "";
  };

  public type Esito = { eventi : Nat; casiNt1 : Nat; errori : Nat; primoErrore : Text };
  func esito() : Esito { { eventi = n; casiNt1 = hashNt1; errori; primoErrore } };

  // `quanti` nuovi eventi; dopo ognuno confronta radice e witness.
  public func passo(quanti : Nat) : async Esito {
    var pendenteTesta = false;
    for (_ in Nat64.range(0, quanti.toNat64())) {
      let e = eventoCasuale();
      let hv = Rif.vecchia(e.id, e.ts, e.tipo, e.rif, e.impronta, e.prev);
      let hi = Rif.ingenua(e.id, e.ts, e.tipo, e.rif, e.impronta, e.prev);
      let hn = nt1.hash(e.id, e.ts, e.tipo, e.rif, e.impronta, e.prev);
      confronta("NT1 (vecchia/ingenua)", hv, hi);
      confronta("NT1 (vecchia/nuova)", hv, hn);
      hashNt1 += 1;
      testa := hv;
      n += 1;
      // 1 volta su 4 come il backfill di certifica_lotto: solo l'evento, testa e lunghezza dopo.
      let conTesta = sotto(4) != 0;
      registraVecchio(e.id, hv, conTesta);
      registraNuovo(e.id, hv, conTesta);
      pendenteTesta := not conTesta;
      // Raramente: riscrittura di un evento esistente (stesso valore o valore diverso).
      if (sotto(50) == 0) {
        let id = sotto(n);
        let v = if (sotto(2) == 0) byteCasuali(32) else hv;
        vecchio.put(pathEvento(id), v);
        nuovo.put(pathEvento(id), v);
      };
      confronta("radice", vecchio.treeHash(), nuovo.treeHash());
      confrontaWitness("testa+lunghezza", [PATH_TESTA, PATH_LUNGHEZZA]);
      confrontaWitness("ultimo evento", [pathEvento(e.id), PATH_TESTA, PATH_LUNGHEZZA]);
      confrontaWitness("evento casuale", [pathEvento(sotto(n)), PATH_TESTA, PATH_LUNGHEZZA]);
      confrontaWitness("evento assente", [pathEvento(n + sotto(1000))]);
      confrontaWitness("label assente", [["eventj" : Blob], ["zz" : Blob], [] : [Blob]]);
    };
    if (pendenteTesta) {
      vecchio.put(PATH_TESTA, testa);
      vecchio.put(PATH_LUNGHEZZA, be64(n));
      nuovo.put(PATH_TESTA, testa);
      nuovo.put(PATH_LUNGHEZZA, be64(n));
      confronta("radice", vecchio.treeHash(), nuovo.treeHash());
    };
    esito();
  };

  // Altri casi NT1 senza toccare l'albero (id grandi, rif, prev vuoto o casuale).
  public func passoNt1(quanti : Nat) : async Esito {
    for (_ in Nat64.range(0, quanti.toNat64())) {
      let e = eventoCasuale();
      let id = if (sotto(3) == 0) (casuale() >> 1).toNat() else sotto(100_000);
      let prev = if (sotto(10) == 0) ("" : Blob) else byteCasuali(32);
      let hv = Rif.vecchia(id, e.ts, e.tipo, e.rif, e.impronta, prev);
      confronta("NT1 (vecchia/ingenua)", hv, Rif.ingenua(id, e.ts, e.tipo, e.rif, e.impronta, prev));
      confronta("NT1 (vecchia/nuova)", hv, nt1.hash(id, e.ts, e.tipo, e.rif, e.impronta, prev));
      hashNt1 += 1;
    };
    esito();
  };

  public type Voci = { nt1 : Nat; evento : Nat; testaLunghezza : Nat; certifiedData : Nat; totale : Nat };
  public type Lato = { byte : Voci; istruzioni : Voci };
  public type Misura = { registrazioni : Nat; eventiPrima : Nat; vecchia : Lato; nuova : Lato; errori : Nat };

  func alloc() : Nat { Prim.rts_total_allocation() };
  func istr() : Nat { Prim.performanceCounter(0).toNat() };

  // Esegue f e somma in byte[k] i byte allocati e in ist[k] le istruzioni.
  func conta(byte : [var Nat], ist : [var Nat], k : Nat, f : () -> ()) {
    let a = alloc();
    let i = istr();
    f();
    let j = istr();
    let b = alloc();
    byte[k] += b - a;
    ist[k] += j - i;
  };

  // Media per registrazione, voce per voce, sullo stato attuale: byte allocati e istruzioni
  // (le istruzioni non comprendono la garbage collection, che gira fuori dal messaggio misurato).
  public func misura(quanti : Nat) : async Misura {
    let prima = n;
    let vb = [var 0, 0, 0, 0];
    let vi = [var 0, 0, 0, 0];
    let nb = [var 0, 0, 0, 0];
    let ni = [var 0, 0, 0, 0];
    for (_ in Nat64.range(0, quanti.toNat64())) {
      let e = eventoCasuale();
      n += 1;
      var hv : Blob = "";
      var hn : Blob = "";
      conta(vb, vi, 0, func() { hv := Rif.vecchia(e.id, e.ts, e.tipo, e.rif, e.impronta, e.prev) });
      conta(nb, ni, 0, func() { hn := nt1.hash(e.id, e.ts, e.tipo, e.rif, e.impronta, e.prev) });
      confronta("NT1 (vecchia/nuova)", hv, hn);
      testa := hv;
      conta(vb, vi, 1, func() { vecchio.put(pathEvento(e.id), hv) });
      conta(vb, vi, 2, func() { vecchio.put(PATH_TESTA, testa); vecchio.put(PATH_LUNGHEZZA, be64(n)) });
      conta(vb, vi, 3, func() { vecchio.setCertifiedData() });
      conta(nb, ni, 1, func() { nuovo.put(pathEvento(e.id), hv) });
      conta(nb, ni, 2, func() { nuovo.put(PATH_TESTA, testa); nuovo.put(PATH_LUNGHEZZA, be64(n)) });
      conta(nb, ni, 3, func() { nuovo.setCertifiedData() });
      confronta("radice", vecchio.treeHash(), nuovo.treeHash());
    };
    func voci(x : [var Nat]) : Voci {
      let q = if (quanti == 0) 1 else quanti;
      let totale = (x[0] + x[1] + x[2] + x[3]) / q;
      { nt1 = x[0] / q; evento = x[1] / q; testaLunghezza = x[2] / q; certifiedData = x[3] / q; totale };
    };
    {
      registrazioni = quanti;
      eventiPrima = prima;
      vecchia = { byte = voci(vb); istruzioni = voci(vi) };
      nuova = { byte = voci(nb); istruzioni = voci(ni) };
      errori;
    };
  };
};

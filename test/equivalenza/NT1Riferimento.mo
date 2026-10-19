// Riferimenti per il test di equivalenza della formula NT1.
//   vecchia: copia letterale di calcolaHash della v0.11.1 (src/main.mo, tag v0.11.1);
//            serve anche a misurarne l'allocazione.
//   ingenua: la formula scritta per esteso, indipendente da entrambe le implementazioni:
//            SHA-256( prevHash || utf8("NT1|" id "|" timestamp "|" tipo "|" rif "|" impronta) )

import Array "mo:core/Array";
import Int "mo:core/Int";
import Nat "mo:core/Nat";
import Nat64 "mo:core/Nat64";
import Text "mo:core/Text";
import VarArray "mo:core/VarArray";
import Sha256 "mo:sha2/Sha256";

module {
  public type Tipo = { #registrata; #revocata };

  func tipoTag(t : Tipo) : Text {
    switch (t) {
      case (#registrata) "R";
      case (#revocata) "V";
    };
  };

  func rifTag(r : ?Nat) : Text {
    switch (r) {
      case null "-";
      case (?n) n.toText();
    };
  };

  public func vecchia(id : Nat, ts : Int, tipo : Tipo, rif : ?Nat, impronta : Text, prev : Blob) : Blob {
    let d = Sha256.new(#sha256);
    d.writeBlob(prev);
    d.writeBlob("NT1|");
    d.writeBlob(cifre(id));
    d.writeBlob("|");
    d.writeBlob(cifre(ts));
    d.writeBlob(("|" # tipoTag(tipo) # "|" # rifTag(rif) # "|" # impronta).encodeUtf8());
    d.sum();
  };

  func cifre(x : Int) : Blob {
    var n : Nat64 = Int.abs(x).toNat64();
    let buf = VarArray.repeat<Nat8>(0, 21);
    var i = 21;
    if (n == 0) { i -= 1; buf[i] := 48 };
    while (n > 0) { i -= 1; buf[i] := (n % 10).toNat().toNat8() + 48; n /= 10 };
    if (x < 0) { i -= 1; buf[i] := 45 };
    let inizio = i;
    Array.tabulate<Nat8>(21 - inizio, func(k) = buf[inizio + k]).toBlob();
  };

  public func ingenua(id : Nat, ts : Int, tipo : Tipo, rif : ?Nat, impronta : Text, prev : Blob) : Blob {
    let testo = "NT1|" # id.toText() # "|" # ts.toText() # "|" # tipoTag(tipo) # "|" # rifTag(rif) # "|" # impronta;
    let d = Sha256.new(#sha256);
    d.writeBlob(prev);
    d.writeBlob(testo.encodeUtf8());
    d.sum();
  };
};

// Formula NT1 della catena (documentata per chi vuole ricalcolarla):
//   SHA-256( prevHash || utf8("NT1|" id "|" timestamp "|" tipo "|" rif "|" impronta) )
// tipo: R = registrata, V = revocata; rif "-" se assente.
// v0.12: un solo Digest riusato (reset) e cifre scritte da un buffer fisso, senza Blob
// temporanei. Stessi byte in ingresso allo SHA-256 della v0.10/v0.11: verificato con
// scripts/test_equivalenza.sh.

import Int "mo:core/Int";
import Nat "mo:core/Nat";
import Nat64 "mo:core/Nat64";
import Text "mo:core/Text";
import VarArray "mo:core/VarArray";
import Sha256 "mo:sha2/Sha256";

module {
  public type Tipo = { #registrata; #revocata };

  // Da usare in un solo flusso di esecuzione alla volta (Motoko non ha concorrenza
  // dentro un messaggio; nessun `await` tra reset e sum).
  public class Hasher() {
    let d = Sha256.new(#sha256);
    let buf = VarArray.repeat<Nat8>(0, 21);
    func byte(i : Nat) : Nat8 = buf[i];

    // Cifre decimali ASCII di x (identiche a Int.toText), con aritmetica a 64 bit.
    func scriviCifre(x : Int) {
      var n : Nat64 = Int.abs(x).toNat64();
      var i = 21;
      if (n == 0) { i -= 1; buf[i] := 48 };
      while (n > 0) { i -= 1; buf[i] := (n % 10).toNat().toNat8() + 48; n /= 10 };
      if (x < 0) { i -= 1; buf[i] := 45 };
      d.writeAccessor(byte, i, 21 - i);
    };

    public func hash(id : Nat, ts : Int, tipo : Tipo, rif : ?Nat, impronta : Text, prev : Blob) : Blob {
      d.reset();
      d.writeBlob(prev);
      d.writeBlob("NT1|");
      scriviCifre(id);
      d.writeBlob("|");
      scriviCifre(ts);
      d.writeBlob(
        switch (tipo) {
          case (#registrata) "|R|";
          case (#revocata) "|V|";
        }
      );
      switch (rif) {
        case null d.writeBlob("-");
        case (?r) scriviCifre(r);
      };
      d.writeBlob("|");
      d.writeBlob(impronta.encodeUtf8());
      d.sum();
    };
  };
};

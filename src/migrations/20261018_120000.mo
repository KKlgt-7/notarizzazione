// Prima migrazione: valori iniziali di tutti i campi stabili di main.mo.
// Una volta applicata NON va mai modificata, rinominata o cancellata:
// ogni cambio futuro di struttura va in un NUOVO file con timestamp successivo.
// Solo import mo:core; tipi copiati da main.mo e strutturalmente identici.

import Blob "mo:core/Blob";
import List "mo:core/List";
import Map "mo:core/Map";

module {
  type Tipo = { #registrata; #revocata };

  type Evento = {
    id : Nat;
    timestamp : Int;
    tipo : Tipo;
    rif : ?Nat;
    impronta : Text;
    prevHash : Blob;
    entryHash : Blob;
    var autore : ?Principal;
    var revocataId : ?Nat;
  };

  type Quota = { inizio : Int; conteggio : Nat };

  type OldActor = {};

  type NewActor = {
    eventi : List.List<Evento>;
    indice : Map.Map<Text, Nat>;
    quote : Map.Map<Principal, Quota>;
    registrate : Map.Map<Principal, Nat>;
    var testa : Blob;
    autorizzati : Map.Map<Principal, ()>;
  };

  public func migration(_old : OldActor) : NewActor {
    {
      eventi = List.empty<Evento>();
      indice = Map.empty<Text, Nat>();
      quote = Map.empty<Principal, Quota>();
      registrate = Map.empty<Principal, Nat>();
      var testa = Blob.fromArray([]);
      autorizzati = Map.empty<Principal, ()>();
    };
  };
};

import Map "mo:core/Map";
import Text "mo:core/Text";
import Time "mo:core/Time";
import Principal "mo:core/Principal";
import Result "mo:core/Result";

persistent actor Notarizzazione {

  public type Ricevuta = {
    timestamp : Int;
    caller : Principal;
  };

  type Quota = {
    inizio : Int;
    conteggio : Nat;
  };

  let FINESTRA_NS : Int = 86_400_000_000_000;
  let MAX_PER_FINESTRA : Nat = 100;

  let registro = Map.empty<Text, Ricevuta>();
  let quote = Map.empty<Principal, Quota>();

  func normalizza(hash : Text) : ?Text {
    let h = Text.toLower(hash);
    if (h.size() != 64) return null;
    for (c in h.chars()) {
      let ok = (c >= '0' and c <= '9') or (c >= 'a' and c <= 'f');
      if (not ok) return null;
    };
    ?h;
  };

  public shared ({ caller }) func registra_impronta(hash : Text) : async Result.Result<Ricevuta, Text> {
    if (Principal.isAnonymous(caller)) {
      return #err("Chiamante anonimo non ammesso");
    };
    let h = switch (normalizza(hash)) {
      case null { return #err("Hash non valido: atteso SHA-256 esadecimale (64 caratteri)") };
      case (?v) v;
    };

    switch (Map.get(registro, Text.compare, h)) {
      case (?esistente) #ok(esistente);
      case null {
        let ora = Time.now();
        let nuova : Quota = switch (Map.get(quote, Principal.compare, caller)) {
          case (?q) {
            if (ora - q.inizio < FINESTRA_NS) {
              if (q.conteggio >= MAX_PER_FINESTRA) {
                return #err("Limite giornaliero raggiunto, riprova più tardi");
              };
              { inizio = q.inizio; conteggio = q.conteggio + 1 };
            } else {
              { inizio = ora; conteggio = 1 };
            };
          };
          case null { { inizio = ora; conteggio = 1 } };
        };
        Map.add(quote, Principal.compare, caller, nuova);

        let ricevuta : Ricevuta = { timestamp = ora; caller };
        Map.add(registro, Text.compare, h, ricevuta);
        #ok(ricevuta);
      };
    };
  };

  // Solo chi ha registrato l'impronta puo' cancellarla.
  // La quota giornaliera NON viene modificata.
  public shared ({ caller }) func cancella_impronta(hash : Text) : async Result.Result<(), Text> {
    if (Principal.isAnonymous(caller)) {
      return #err("Chiamante anonimo non ammesso");
    };
    let h = switch (normalizza(hash)) {
      case null { return #err("Hash non valido: atteso SHA-256 esadecimale (64 caratteri)") };
      case (?v) v;
    };
    switch (Map.get(registro, Text.compare, h)) {
      case null { #err("Impronta non trovata") };
      case (?ricevuta) {
        if (ricevuta.caller != caller) {
          return #err("Non autorizzato: solo chi ha registrato puo' cancellare");
        };
        ignore Map.remove(registro, Text.compare, h);
        #ok;
      };
    };
  };

  public query func verifica_impronta(hash : Text) : async ?Ricevuta {
    switch (normalizza(hash)) {
      case null null;
      case (?h) Map.get(registro, Text.compare, h);
    };
  };

  public query func totale_documenti() : async Nat {
    Map.size(registro);
  };

  public query func versione() : async Text {
    "0.3-dev";
  };
};

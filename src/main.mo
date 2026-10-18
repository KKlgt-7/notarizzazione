import Array "mo:core/Array";
import Blob "mo:core/Blob";
import CertifiedData "mo:core/CertifiedData";
import Int "mo:core/Int";
import List "mo:core/List";
import Map "mo:core/Map";
import Nat "mo:core/Nat";
import Nat64 "mo:core/Nat64";
import Nat8 "mo:core/Nat8";
import Principal "mo:core/Principal";
import Result "mo:core/Result";
import Text "mo:core/Text";
import Time "mo:core/Time";
import Sha256 "mo:sha2/Sha256";
import CertTree "certificazione/CertTree";

persistent actor Notarizzazione {

  public type Tipo = { #registrata; #revocata };
  public type Stato = { #attiva; #revocata };

  // `autore` e `revocataId` sono fuori dall'hash: cancellare l'autore
  // non rompe la catena.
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

  public type Ricevuta = {
    id : Nat;
    timestamp : Int;
    entryHash : Blob;
    caller : Principal;
    nuova : Bool;
  };
  public type Verifica = { id : Nat; timestamp : Int; stato : Stato; entryHash : Blob };
  public type EventoPubblico = {
    id : Nat;
    timestamp : Int;
    tipo : Tipo;
    rif : ?Nat;
    impronta : Text;
    prevHash : Blob;
    entryHash : Blob;
  };
  public type Testa = { lunghezza : Nat; entryHash : Blob };
  // v0.8: `certificato` copre la radice dell'albero certificato; `witness` rivela
  // ["testa"] e ["lunghezza"] dentro quell'albero.
  public type TestaCertificata = { lunghezza : Nat; entryHash : Blob; certificato : ?Blob; witness : Blob };
  public type ProvaEvento = { evento : EventoPubblico; certificato : ?Blob; witness : Blob };
  public type StatoCertificazione = { certificatiFino : Nat; totaleEventi : Nat; completo : Bool };

  transient let FINESTRA_NS : Int = 86_400_000_000_000;
  transient let MAX_PER_FINESTRA : Nat = 100;
  transient let MAX_REGISTRAZIONI_PER_PRINCIPAL : Nat = 1_000;
  transient let MAX_REGISTRAZIONI : Nat = 50_000;

  // Campi stabili: solo tipo, il valore iniziale viene da src/migrations/.
  let eventi : List.List<Evento>;
  let indice : Map.Map<Text, Nat>;
  let quote : Map.Map<Principal, Quota>;
  let registrate : Map.Map<Principal, Nat>;
  var testa : Blob;
  // Chi puo' registrare: gestita solo dai controllori del canister.
  let autorizzati : Map.Map<Principal, ()>;
  // v0.8 (migrazione 20261019_090000): albero certificato e cursore del backfill.
  // Tutti gli eventi con id < certificatiFino sono nell'albero.
  let certStore : CertTree.Store;
  var certificatiFino : Nat;

  transient let ct = CertTree.Ops(certStore);
  transient let MAX_LOTTO : Nat = 500;

  // Albero certificato (radice firmata dalla subnet):
  //   ["eventi", be64(id)] -> entryHash dell'evento (32 byte)
  //   ["testa"]            -> testa della catena
  //   ["lunghezza"]        -> be64(numero di eventi)
  // be64 = intero senza segno a 8 byte, big-endian.

  func normalizza(hash : Text) : ?Text {
    let h = Text.toLower(hash);
    if (h.size() != 64) return null;
    for (c in h.chars()) {
      let ok = (c >= '0' and c <= '9') or (c >= 'a' and c <= 'f');
      if (not ok) return null;
    };
    ?h;
  };

  func tipoTag(t : Tipo) : Text {
    switch (t) {
      case (#registrata) "R";
      case (#revocata) "V";
    };
  };

  func rifTag(r : ?Nat) : Text {
    switch (r) {
      case null "-";
      case (?n) Nat.toText(n);
    };
  };

  // Formula (versione "NT1"), documentata per chi vuole ricalcolarla:
  //   SHA-256( prevHash || utf8("NT1|" id "|" timestamp "|" tipo "|" rif "|" impronta) )
  // tipo: R = registrata, V = revocata. `autore` e `revocataId` NON fanno parte dell'hash.
  func calcolaHash(id : Nat, ts : Int, tipo : Tipo, rif : ?Nat, impronta : Text, prev : Blob) : Blob {
    let corpo = "NT1|" # Nat.toText(id) # "|" # Int.toText(ts) # "|" # tipoTag(tipo) # "|" # rifTag(rif) # "|" # impronta;
    let bytes = Array.concat(Blob.toArray(prev), Blob.toArray(Text.encodeUtf8(corpo)));
    Sha256.fromBlob(#sha256, Blob.fromArray(bytes));
  };

  func be64(n : Nat) : Blob {
    let x = Nat64.fromNat(n);
    Blob.fromArray(Array.tabulate<Nat8>(8, func(i) = Nat8.fromNat(Nat64.toNat((x >> Nat64.fromNat(8 * (7 - i))) & 0xff))));
  };

  func pathEvento(id : Nat) : [Blob] { [Text.encodeUtf8("eventi"), be64(id)] };
  transient let PATH_TESTA : [Blob] = [Text.encodeUtf8("testa")];
  transient let PATH_LUNGHEZZA : [Blob] = [Text.encodeUtf8("lunghezza")];

  func certificaTesta() {
    ct.put(PATH_TESTA, testa);
    ct.put(PATH_LUNGHEZZA, be64(List.size(eventi)));
    ct.setCertifiedData();
  };

  // A ogni installazione e upgrade: testa e lunghezza nell'albero, radice certificata.
  certificaTesta();

  func aggiungi(tipo : Tipo, rif : ?Nat, impronta : Text, autore : Principal) : Evento {
    let id = List.size(eventi);
    let ts = Time.now();
    let prev = testa;
    let h = calcolaHash(id, ts, tipo, rif, impronta, prev);
    let e : Evento = {
      id;
      timestamp = ts;
      tipo;
      rif;
      impronta;
      prevHash = prev;
      entryHash = h;
      var autore = ?autore;
      var revocataId = null;
    };
    List.add(eventi, e);
    testa := h;
    ct.put(pathEvento(id), h);
    if (certificatiFino == id) certificatiFino := id + 1;
    certificaTesta();
    e;
  };

  func eAutorizzato(p : Principal) : Bool {
    switch (Map.get(autorizzati, Principal.compare, p)) {
      case (?_) true;
      case null false;
    };
  };

  public shared ({ caller }) func autorizza(p : Principal) : async Result.Result<(), Text> {
    if (not Principal.isController(caller)) {
      return #err("Solo un controllore puo autorizzare");
    };
    if (Principal.isAnonymous(p)) {
      return #err("Il principal anonimo non puo essere autorizzato");
    };
    Map.add(autorizzati, Principal.compare, p, ());
    #ok;
  };

  public shared ({ caller }) func revoca_autorizzazione(p : Principal) : async Result.Result<(), Text> {
    if (not Principal.isController(caller)) {
      return #err("Solo un controllore puo revocare autorizzazioni");
    };
    ignore Map.remove(autorizzati, Principal.compare, p);
    #ok;
  };

  // Backfill a lotti degli eventi registrati prima della v0.8. Solo controllori.
  // Da chiamare dopo l'upgrade finche' `completo` = true. Idempotente.
  public shared ({ caller }) func certifica_lotto(max : Nat) : async Result.Result<StatoCertificazione, Text> {
    if (not Principal.isController(caller)) {
      return #err("Solo un controllore puo certificare gli eventi");
    };
    let n = List.size(eventi);
    let limite = if (max > MAX_LOTTO) MAX_LOTTO else max;
    var fatti = 0;
    while (certificatiFino < n and fatti < limite) {
      switch (List.get(eventi, certificatiFino)) {
        case (?e) { ct.put(pathEvento(e.id), e.entryHash) };
        case null { return #err("Errore interno") };
      };
      certificatiFino += 1;
      fatti += 1;
    };
    certificaTesta();
    #ok(statoCertificazione());
  };

  func statoCertificazione() : StatoCertificazione {
    let n = List.size(eventi);
    { certificatiFino; totaleEventi = n; completo = certificatiFino >= n };
  };

  public query func stato_certificazione() : async StatoCertificazione {
    statoCertificazione();
  };

  public shared query ({ caller }) func sono_autorizzato() : async Bool {
    eAutorizzato(caller);
  };

  func numeroRegistrate(p : Principal) : Nat {
    switch (Map.get(registrate, Principal.compare, p)) {
      case (?n) n;
      case null 0;
    };
  };

  func aggiornaQuota(caller : Principal, ora : Int) : Result.Result<Quota, Text> {
    switch (Map.get(quote, Principal.compare, caller)) {
      case (?q) {
        if (ora - q.inizio < FINESTRA_NS) {
          if (q.conteggio >= MAX_PER_FINESTRA) {
            return #err("Limite giornaliero raggiunto, riprova più tardi");
          };
          #ok({ inizio = q.inizio; conteggio = q.conteggio + 1 });
        } else {
          #ok({ inizio = ora; conteggio = 1 });
        };
      };
      case null { #ok({ inizio = ora; conteggio = 1 }) };
    };
  };

  public shared ({ caller }) func registra_impronta(hash : Text) : async Result.Result<Ricevuta, Text> {
    if (Principal.isAnonymous(caller)) {
      return #err("Chiamante anonimo non ammesso");
    };
    if (not eAutorizzato(caller)) {
      return #err("Non autorizzato a registrare");
    };
    let h = switch (normalizza(hash)) {
      case null { return #err("Hash non valido: atteso SHA-256 esadecimale (64 caratteri)") };
      case (?v) v;
    };

    switch (Map.get(indice, Text.compare, h)) {
      case (?id) {
        switch (List.get(eventi, id)) {
          case null { #err("Errore interno") };
          case (?e) {
            if (e.revocataId != null) {
              return #err("Impronta revocata: non registrabile di nuovo");
            };
            if (e.autore != ?caller) {
              return #err("Impronta registrata da un altro utente");
            };
            #ok({ id = e.id; timestamp = e.timestamp; entryHash = e.entryHash; caller; nuova = false });
          };
        };
      };
      case null {
        if (Map.size(indice) >= MAX_REGISTRAZIONI) {
          return #err("Registro pieno");
        };
        let n = numeroRegistrate(caller);
        if (n >= MAX_REGISTRAZIONI_PER_PRINCIPAL) {
          return #err("Limite di registrazioni per Principal raggiunto");
        };
        let ora = Time.now();
        let nuovaQuota = switch (aggiornaQuota(caller, ora)) {
          case (#err(m)) { return #err(m) };
          case (#ok(q)) q;
        };
        Map.add(quote, Principal.compare, caller, nuovaQuota);
        Map.add(registrate, Principal.compare, caller, n + 1);
        let e = aggiungi(#registrata, null, h, caller);
        Map.add(indice, Text.compare, h, e.id);
        #ok({ id = e.id; timestamp = e.timestamp; entryHash = e.entryHash; caller; nuova = true });
      };
    };
  };

  // Solo chi ha registrato puo' revocare. Aggiunge un evento alla catena.
  public shared ({ caller }) func revoca_impronta(hash : Text) : async Result.Result<Ricevuta, Text> {
    if (Principal.isAnonymous(caller)) {
      return #err("Chiamante anonimo non ammesso");
    };
    let h = switch (normalizza(hash)) {
      case null { return #err("Hash non valido: atteso SHA-256 esadecimale (64 caratteri)") };
      case (?v) v;
    };
    let id = switch (Map.get(indice, Text.compare, h)) {
      case null { return #err("Impronta non trovata") };
      case (?v) v;
    };
    switch (List.get(eventi, id)) {
      case null { #err("Errore interno") };
      case (?e) {
        if (e.autore != ?caller) {
          return #err("Non autorizzato: solo chi ha registrato puo' revocare");
        };
        if (e.revocataId != null) {
          return #err("Gia' revocata");
        };
        let r = aggiungi(#revocata, ?e.id, h, caller);
        e.revocataId := ?r.id;
        #ok({ id = r.id; timestamp = r.timestamp; entryHash = r.entryHash; caller; nuova = true });
      };
    };
  };

  // Cancella il collegamento con il Principal (registrazione e, se c'e', revoca).
  // La catena resta valida. Dopo questo passo nessuno puo' piu' revocare.
  public shared ({ caller }) func cancella_autore(hash : Text) : async Result.Result<(), Text> {
    if (Principal.isAnonymous(caller)) {
      return #err("Chiamante anonimo non ammesso");
    };
    let h = switch (normalizza(hash)) {
      case null { return #err("Hash non valido: atteso SHA-256 esadecimale (64 caratteri)") };
      case (?v) v;
    };
    let id = switch (Map.get(indice, Text.compare, h)) {
      case null { return #err("Impronta non trovata") };
      case (?v) v;
    };
    switch (List.get(eventi, id)) {
      case null { #err("Errore interno") };
      case (?e) {
        if (e.autore != ?caller) {
          return #err("Non autorizzato: solo chi ha registrato puo' cancellare il collegamento");
        };
        e.autore := null;
        switch (e.revocataId) {
          case (?rid) {
            switch (List.get(eventi, rid)) {
              case (?r) { r.autore := null };
              case null {};
            };
          };
          case null {};
        };
        #ok;
      };
    };
  };

  public query func verifica_impronta(hash : Text) : async ?Verifica {
    switch (normalizza(hash)) {
      case null null;
      case (?h) {
        switch (Map.get(indice, Text.compare, h)) {
          case null null;
          case (?id) {
            switch (List.get(eventi, id)) {
              case null null;
              case (?e) {
                let stato : Stato = if (e.revocataId == null) #attiva else #revocata;
                ?{ id = e.id; timestamp = e.timestamp; stato; entryHash = e.entryHash };
              };
            };
          };
        };
      };
    };
  };

  public query func evento(id : Nat) : async ?EventoPubblico {
    switch (List.get(eventi, id)) {
      case null null;
      case (?e) {
        ?{
          id = e.id;
          timestamp = e.timestamp;
          tipo = e.tipo;
          rif = e.rif;
          impronta = e.impronta;
          prevHash = e.prevHash;
          entryHash = e.entryHash;
        };
      };
    };
  };

  // Eventi pubblici a pagine: al massimo 100 per chiamata.
  public query func eventi_pagina(da : Nat, quanti : Nat) : async [EventoPubblico] {
    let n = List.size(eventi);
    let max = if (quanti > 100) 100 else quanti;
    let fine = if (da + max > n) n else da + max;
    let out = List.empty<EventoPubblico>();
    var i = da;
    while (i < fine) {
      switch (List.get(eventi, i)) {
        case (?e) {
          List.add(out, { id = e.id; timestamp = e.timestamp; tipo = e.tipo; rif = e.rif; impronta = e.impronta; prevHash = e.prevHash; entryHash = e.entryHash });
        };
        case null {};
      };
      i += 1;
    };
    List.toArray(out);
  };

  // Prova di un singolo evento: chiamare come query. null se l'evento non esiste
  // o non e' ancora nell'albero (backfill in corso).
  public query func prova_evento(id : Nat) : async ?ProvaEvento {
    if (id >= certificatiFino) return null;
    switch (List.get(eventi, id)) {
      case null null;
      case (?e) {
        ?{
          evento = { id = e.id; timestamp = e.timestamp; tipo = e.tipo; rif = e.rif; impronta = e.impronta; prevHash = e.prevHash; entryHash = e.entryHash };
          certificato = CertifiedData.getCertificate();
          witness = ct.encodeWitness(ct.reveals([pathEvento(id), PATH_TESTA, PATH_LUNGHEZZA].vals()));
        };
      };
    };
  };

  public query func testa_catena() : async Testa {
    { lunghezza = List.size(eventi); entryHash = testa };
  };

  // Da chiamare come query: in una chiamata update il certificato e' null.
  public query func testa_certificata() : async TestaCertificata {
    {
      lunghezza = List.size(eventi);
      entryHash = testa;
      certificato = CertifiedData.getCertificate();
      witness = ct.encodeWitness(ct.reveals([PATH_TESTA, PATH_LUNGHEZZA].vals()));
    };
  };

  public query func totale_documenti() : async Nat {
    Map.size(indice);
  };
};

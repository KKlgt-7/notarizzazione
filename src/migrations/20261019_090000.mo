// Seconda migrazione (v0.8): albero certificato per singolo evento.
// Una volta applicata NON va mai modificata, rinominata o cancellata.
// Aggiunge due campi; gli altri campi stabili restano come sono.
// Dipende da src/certificazione/ (porting di ic-certification): i suoi tipi sono congelati.

import CertTree "../certificazione/CertTree";

module {
  type OldActor = {};

  type NewActor = {
    certStore : CertTree.Store;
    var certificatiFino : Nat;
  };

  public func migration(_old : OldActor) : NewActor {
    {
      certStore = CertTree.newStore();
      var certificatiFino = 0;
    };
  };
};

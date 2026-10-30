// Accesso al registro (canister notarizzazione, istanza di demo). Solo metodi che esistono in
// src/main.did; i valori Candid sono convertiti in una forma semplice (bigint, Uint8Array, null).
import { Actor, HttpAgent } from "@icp-sdk/core/agent";

export const idlFactory = ({ IDL }) => {
  const EventoPubblico = IDL.Record({
    id: IDL.Nat, timestamp: IDL.Int, tipo: IDL.Variant({ registrata: IDL.Null, revocata: IDL.Null }),
    rif: IDL.Opt(IDL.Nat), impronta: IDL.Text, prevHash: IDL.Vec(IDL.Nat8), entryHash: IDL.Vec(IDL.Nat8),
  });
  const Ricevuta = IDL.Record({
    id: IDL.Nat, timestamp: IDL.Int, entryHash: IDL.Vec(IDL.Nat8), caller: IDL.Principal, nuova: IDL.Bool,
  });
  const Verifica = IDL.Record({
    id: IDL.Nat, timestamp: IDL.Int, stato: IDL.Variant({ attiva: IDL.Null, revocata: IDL.Null }), entryHash: IDL.Vec(IDL.Nat8),
  });
  const ProvaEvento = IDL.Record({
    evento: EventoPubblico, certificato: IDL.Opt(IDL.Vec(IDL.Nat8)), witness: IDL.Vec(IDL.Nat8),
  });
  return IDL.Service({
    registra_impronta: IDL.Func([IDL.Text], [IDL.Variant({ ok: Ricevuta, err: IDL.Text })], []),
    sono_autorizzato: IDL.Func([], [IDL.Bool], ["query"]),
    verifica_impronta: IDL.Func([IDL.Text], [IDL.Opt(Verifica)], ["query"]),
    prova_evento: IDL.Func([IDL.Nat], [IDL.Opt(ProvaEvento)], ["query"]),
    evento: IDL.Func([IDL.Nat], [IDL.Opt(EventoPubblico)], ["query"]),
    totale_documenti: IDL.Func([], [IDL.Nat], ["query"]),
  });
};

const opt = (x) => (x.length ? x[0] : null);
const bytes = (x) => Uint8Array.from(x);

export const normEvento = (e) => ({
  id: BigInt(e.id),
  timestamp: BigInt(e.timestamp),
  tipo: "registrata" in e.tipo ? "registrata" : "revocata",
  rif: e.rif.length ? BigInt(e.rif[0]) : null,
  impronta: e.impronta,
  prevHash: bytes(e.prevHash),
  entryHash: bytes(e.entryHash),
});

// rootKey: dal cookie ic_env (browser) o da `icp network status` (test). Mai scaricata dalla rete.
// host: il browser passa location.origin. Senza host, @icp-sdk/core 6.1.1 su una pagina *.localhost
// chiamerebbe http://localhost:8000, un'altra origine bloccata da connect-src 'self' in _headers.
// Da rivedere per mainnet (icp.net non e' tra gli host che l'agent riconosce).
export async function creaRegistro({ host, canisterId, rootKey, identity }) {
  const agent = await HttpAgent.create({ host, rootKey, identity });
  const a = Actor.createActor(idlFactory, { agent, canisterId });
  return {
    canisterId,
    agent,
    sonoAutorizzato: () => a.sono_autorizzato(),
    async registra(impronta) {
      const r = await a.registra_impronta(impronta);
      if ("err" in r) throw new Error(r.err);
      return { id: BigInt(r.ok.id), timestamp: BigInt(r.ok.timestamp), entryHash: bytes(r.ok.entryHash), nuova: r.ok.nuova };
    },
    async verificaImpronta(impronta) {
      const r = opt(await a.verifica_impronta(impronta));
      return r && {
        id: BigInt(r.id), timestamp: BigInt(r.timestamp),
        stato: "attiva" in r.stato ? "attiva" : "revocata", entryHash: bytes(r.entryHash),
      };
    },
    async provaEvento(id) {
      const r = opt(await a.prova_evento(BigInt(id)));
      return r && {
        evento: normEvento(r.evento),
        certificato: r.certificato.length ? bytes(r.certificato[0]) : null,
        witness: bytes(r.witness),
      };
    },
    async evento(id) {
      const r = opt(await a.evento(BigInt(id)));
      return r && normEvento(r);
    },
    totaleDocumenti: async () => BigInt(await a.totale_documenti()),
  };
}

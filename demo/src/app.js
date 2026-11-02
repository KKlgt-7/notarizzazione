// Interfaccia della demo: Clienti, Misure, Verifica, Fascicolo.
// Il file scelto non lascia mai il browser: in rete va solo l'impronta NTC1.
import { safeGetCanisterEnv } from "@icp-sdk/core/agent/canister-env";
import { Principal } from "@icp-sdk/core/principal";
import * as F from "./fascicolo.js";
import { accedi, creaAccesso, esci, identitaAttuale, rimuoviChiaveVecchia } from "./identita.js";
import { MAX_BYTE, jsonConInteri, leggiRicevuta } from "./impronta.js";
import { creaRegistro } from "./rete.js";
import { catenaAttorno, verificaDocumento } from "./verifica.js";

/* global __REGISTRO_ID__ */
const REGISTRO_ID = __REGISTRO_ID__; // inserito da demo/build.mjs

const memoria = (() => {
  try { const m = window.localStorage; m.getItem("prova"); return m; } catch { return null; }
})() ?? { getItem: () => null, setItem: () => { throw new Error("memoria non disponibile"); }, removeItem: () => {} };

const ui = {
  stato: F.carica(memoria),
  cliente: null,
  registro: null,
  rootKey: null,
  accesso: null,       // AuthClient di Internet Identity
  principal: null,     // principal II, null senza accesso
  autorizzato: false,
  errore: null,
  erroreAccesso: null, // ultimo accesso non completato
  registrazione: null, // esito dell'ultima registrazione
  verifica: null,      // esito dell'ultima verifica
  bozza: null,         // scelta in Misure non ancora registrata: { cliente, misura, file, tipo, data }
};
ui.cliente = ui.stato.clienti[0]?.codice ?? null;

// ---------- utilita' ----------
const $ = (sel) => document.querySelector(sel);
function el(tag, attrs = {}, ...figli) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const f of figli.flat()) if (f !== null && f !== undefined && f !== false) n.append(f instanceof Node ? f : String(f));
  return n;
}
const formatoData = new Intl.DateTimeFormat("it-IT", { dateStyle: "long", timeStyle: "medium", timeZone: "Europe/Rome" });
const data = (d) => `${formatoData.format(d)} (ora italiana)`;
const daNs = (ns) => new Date(Number(BigInt(ns) / 1_000_000n));
const breve = (h) => (h.length > 20 ? `${h.slice(0, 8)}…${h.slice(-8)}` : h);
const hexDi = (u) => Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
const impronta = (h, completa = false) => el("span", { class: "mono", title: h, text: completa ? h : breve(h) });
const clienteAttivo = () => ui.stato.clienti.find((c) => c.codice === ui.cliente) ?? null;
const etichettaCliente = (c) => `${c.codice} · ${c.nome} · ${F.TIPI_SOGGETTO[c.tipo]}`;
const dati = (coppie) => el("dl", { class: "dati" }, coppie.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", {}, v)]));
const formatoGiorno = new Intl.DateTimeFormat("it-IT", { dateStyle: "long", timeZone: "UTC" });
const giorno = (s) => formatoGiorno.format(new Date(`${s}T00:00:00Z`)); // AAAA-MM-GG, data senza ora
const tipoTesto = (e) => F.nomeTipoDocumento(e.tipoDocumento) + (e.approvatoIl ? `, approvato il ${giorno(e.approvatoIl)}` : "");
// Etichette del riesame: solo per gli stati che chiedono attenzione.
const etichettaRiesame = (s) => s === "scaduto" ? el("span", { class: "stato manca", text: "Riesame scaduto" })
  : s === "entro30" ? el("span", { class: "stato avviso", text: "Riesame entro 30 giorni" }) : null;
const contiRiesame = (scaduti, entro30) => [ // piatto: el() appiattisce un solo livello
  ...(scaduti ? [" ", el("span", { class: "stato manca", text: `${scaduti} ${scaduti === 1 ? "riesame scaduto" : "riesami scaduti"}` })] : []),
  ...(entro30 ? [" ", el("span", { class: "stato avviso", text: `${entro30} ${entro30 === 1 ? "riesame" : "riesami"} entro 30 giorni` })] : []),
];

function scarica(nome, testo, tipo) {
  const url = URL.createObjectURL(new Blob([testo], { type: tipo }));
  const a = el("a", { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Errori del browser (DOMException, in inglese) per nome, poi messaggi noti.
const ERRORI_BROWSER = {
  NotReadableError: "Il file non si può leggere: forse è stato modificato dopo la scelta. Selezionalo di nuovo.",
  NotFoundError: "Il file non si trova più: forse è stato spostato o eliminato dopo la scelta. Selezionalo di nuovo.",
  SecurityError: "Il browser non permette di leggere questo file. Selezionalo di nuovo o copialo in un'altra cartella.",
  AbortError: "Lettura del file interrotta. Riprova.",
  EncodingError: "Il file non si può leggere: selezionalo di nuovo.",
  QuotaExceededError: "Memoria del browser piena: il fascicolo non si può salvare in questo browser.",
  OperationError: "Calcolo dell'impronta non riuscito nel browser. Riprova.",
  NotAllowedError: "Operazione non consentita dal browser.",
};
function messaggioErrore(err) {
  if (err?.name && ERRORI_BROWSER[err.name]) return ERRORI_BROWSER[err.name];
  const m = String(err?.message ?? err);
  if (/could not be read|NotReadableError/i.test(m)) return ERRORI_BROWSER.NotReadableError;
  if (/could not be found/i.test(m)) return ERRORI_BROWSER.NotFoundError;
  if (/out of memory|allocation failed|Array buffer allocation/i.test(m)) return "Memoria insufficiente per leggere il file nel browser.";
  if (m.includes("Non autorizzato a registrare")) return "Questa identità non è ancora abilitata a registrare.";
  if (m.includes("Limite giornaliero")) return "Limite giornaliero di registrazioni raggiunto per questa identità: riprova domani.";
  if (/fetch|network|Failed to/i.test(m)) return "Registro non raggiungibile: controlla che la rete locale sia attiva.";
  return m;
}

// ---------- tema chiaro/scuro ----------
// Senza scelta salvata si segue il sistema; tema.js applica la scelta prima del disegno.
const CHIAVE_TEMA = "cybervault-demo:tema";
const scuroDiSistema = window.matchMedia?.("(prefers-color-scheme: dark)");
const temaAttivo = () => document.documentElement.dataset.theme ?? (scuroDiSistema?.matches ? "dark" : "light");
function disegnaTema() {
  const b = $("#tema");
  const scuro = temaAttivo() === "dark";
  b.textContent = scuro ? "Tema chiaro" : "Tema scuro";
  b.setAttribute("aria-label", scuro ? "Passa al tema chiaro" : "Passa al tema scuro");
}
function preparaTema() {
  $("#tema").addEventListener("click", () => {
    const nuovo = temaAttivo() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = nuovo;
    try { memoria.setItem(CHIAVE_TEMA, nuovo); } catch { /* resta per questa pagina */ }
    disegnaTema();
  });
  scuroDiSistema?.addEventListener?.("change", disegnaTema);
  disegnaTema();
}

// ---------- azzera demo ----------
function disegnaAzzera(aperta = false) {
  const box = $("#azzera");
  if (!aperta) {
    box.replaceChildren(el("button", {
      type: "button", class: "secondario", text: "Azzera demo…",
      onclick: () => { disegnaAzzera(true); box.querySelector("button.pericolo").focus(); },
    }));
    return;
  }
  const chiudi = () => { disegnaAzzera(false); box.querySelector("button").focus(); };
  box.replaceChildren(el("div", { class: "conferma", role: "group", "aria-labelledby": "titolo-azzera" },
    el("p", { id: "titolo-azzera" }, el("strong", { text: "Azzerare la demo in questo browser?" })),
    el("p", { text: "Le registrazioni già fatte restano nel registro: si azzera solo il fascicolo di questo browser." }),
    el("p", { text: "Si cancellano clienti, evidenze e ricevute salvate qui. Le ricevute già scaricate restano nei tuoi file; l'accesso con Internet Identity resta com'è." }),
    el("div", { class: "azioni" },
      el("button", {
        type: "button", class: "pericolo", text: "Sì, azzera la demo",
        onclick: () => {
          F.azzera(memoria);
          Object.assign(ui, { stato: F.statoVuoto(), cliente: null, registrazione: null, verifica: null, bozza: null });
          disegnaAzzera(false);
          mostra("clienti");
          $("#avviso-clienti").textContent = "Demo azzerata: il fascicolo di questo browser è vuoto.";
        },
      }),
      el("button", { type: "button", class: "secondario", text: "Annulla", onclick: chiudi }))));
}

// ---------- navigazione ----------
const SEZIONI = { clienti: disegnaClienti, misure: disegnaMisure, verifica: disegnaVerifica, fascicolo: disegnaFascicolo };
let sezioneAttiva = "clienti";

function mostra(nome, { fuoco = true } = {}) {
  sezioneAttiva = nome;
  for (const b of document.querySelectorAll("[data-sezione]")) {
    if (b.dataset.sezione === nome) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  for (const k of Object.keys(SEZIONI)) $(`#sezione-${k}`).hidden = k !== nome;
  SEZIONI[nome]();
  if (fuoco) $(`#titolo-${nome}`)?.focus();
}
const ridisegna = () => SEZIONI[sezioneAttiva]();

function titolo(nome, testo) {
  return el("h2", { id: `titolo-${nome}`, tabindex: "-1", text: testo });
}

function senzaCliente(sezione) {
  return el("div", { class: "scheda" },
    el("p", { text: "Scegli prima un cliente, o aggiungine uno." }),
    el("button", { type: "button", class: "secondario", onclick: () => mostra("clienti"), text: "Vai a Clienti" }));
}

// ---------- intestazione: identita' e registro ----------
function disegnaIdentita() {
  const box = $("#identita");
  if (ui.errore) { box.replaceChildren(el("strong", { text: "Registro non raggiungibile. " }), ui.errore); return; }
  const copia = el("button", {
    type: "button", class: "secondario", text: "Copia principal",
    onclick: async () => {
      try { await navigator.clipboard.writeText(ui.principal); copia.textContent = "Copiato"; }
      catch { copia.textContent = "Copia non riuscita: selezionalo a mano"; }
    },
  });
  const registro = el("p", { class: "aiuto" }, "Registro demo: ", el("span", { class: "mono", text: REGISTRO_ID }));
  const nonCompletato = ui.erroreAccesso
    ? el("p", { class: "aiuto", role: "alert", text: `Accesso non completato: ${ui.erroreAccesso}` }) : "";
  if (!ui.principal) {
    const entra = el("button", {
      type: "button", class: "primario", text: "Accedi con Internet Identity", disabled: !ui.accesso,
      // accedi() come prima istruzione, senza await prima: il popup deve partire dal clic (Safari).
      onclick: () => {
        accedi(ui.accesso).then(() => { ui.erroreAccesso = null; return collegaIdentita(); }, (err) => {
          if (err?.name === "SupersededError") return; // un accesso o un'uscita piu' recente ha preso il suo posto
          console.error("Accesso con Internet Identity non completato:", err);
          ui.erroreAccesso = String(err?.message ?? err); // testo originale: serve per capire cosa e' fallito
          disegnaIdentita();
        });
      },
    });
    box.replaceChildren(
      el("p", { text: "Accedi con Internet Identity per registrare evidenze. Le verifiche funzionano anche senza accesso." }),
      nonCompletato, registro, el("div", { class: "azioni" }, entra));
    return;
  }
  const ricontrolla = el("button", { type: "button", class: "secondario", text: "Ricontrolla", onclick: aggiornaAutorizzazione });
  const esciBtn = el("button", {
    type: "button", class: "secondario", text: "Esci",
    onclick: async () => {
      esciBtn.disabled = true;
      try { await esci(ui.accesso); } catch (err) { console.error("Uscita non riuscita:", err); }
      await collegaIdentita();
    },
  });
  box.replaceChildren(
    el("p", {}, "Internet Identity: ", el("span", { class: "mono", text: ui.principal })),
    el("p", {},
      ui.autorizzato
        ? el("span", { class: "stato ok", text: "Abilitata a registrare" })
        : el("span", { class: "stato manca", text: "Non ancora abilitata a registrare" }),
      ui.autorizzato ? "" : " L'amministratore della demo deve autorizzare questo principal. Le verifiche funzionano comunque."),
    registro,
    el("div", { class: "azioni" }, copia, ui.autorizzato ? "" : ricontrolla, esciBtn),
  );
}

async function aggiornaAutorizzazione() {
  try { ui.autorizzato = await ui.registro.sonoAutorizzato(); ui.errore = null; }
  catch (err) { console.error("Controllo dell'abilitazione non riuscito:", err); ui.errore = messaggioErrore(err); }
  disegnaIdentita();
  ridisegna();
}

// Allinea registro e intestazione alla sessione Internet Identity: all'avvio, dopo accesso o uscita,
// e a ogni cambio di stato (anche da un'altra scheda). Senza accesso il registro e' anonimo: solo verifiche.
let giro = 0; // scarta i risultati di un allineamento superato da uno piu' recente
async function collegaIdentita() {
  const mio = ++giro;
  try {
    const identita = await identitaAttuale(ui.accesso);
    const principal = identita?.getPrincipal();
    if (principal?.isAnonymous()) throw new Error("Internet Identity ha restituito il principal anonimo (2vxsx-fae): accesso non riuscito");
    const registro = await creaRegistro({
      host: location.origin, canisterId: Principal.fromText(REGISTRO_ID), rootKey: ui.rootKey, identity: identita ?? undefined,
    });
    if (mio !== giro) return;
    Object.assign(ui, { registro, principal: principal?.toText() ?? null, autorizzato: false, errore: null });
  } catch (err) {
    if (mio !== giro) return;
    console.error("Collegamento al registro non riuscito:", err);
    ui.errore = messaggioErrore(err);
    disegnaIdentita();
    return;
  }
  if (ui.principal) await aggiornaAutorizzazione();
  else { disegnaIdentita(); ridisegna(); }
}

// ---------- Clienti ----------
function disegnaClienti() {
  const s = $("#sezione-clienti");
  const nome = el("input", { type: "text", id: "nome-cliente", required: true, maxlength: "80", autocomplete: "off" });
  const radio = (valore, testo, scelto) => el("label", {},
    el("input", { type: "radio", name: "tipo-cliente", value: valore, checked: scelto, required: true }), testo);
  const form = el("form", {
    class: "scheda",
    onsubmit: (ev) => {
      ev.preventDefault();
      const tipo = form.querySelector("input[name=tipo-cliente]:checked")?.value;
      const c = F.aggiungiCliente(ui.stato, { nome: nome.value, tipo });
      ui.cliente = c.codice;
      F.salva(memoria, ui.stato);
      disegnaClienti();
      $("#avviso-clienti").textContent = `Cliente ${c.codice} aggiunto e selezionato.`;
    },
  },
  el("h3", { text: "Nuovo cliente" }),
  el("div", { class: "campo" },
    el("label", { for: "nome-cliente", text: "Nome del cliente" }),
    nome,
    el("p", { class: "aiuto", text: "Il nome resta solo in questo browser. Nel registro non vanno mai nomi né codici dei clienti." })),
  el("fieldset", {}, el("legend", { text: "Classificazione NIS2" }),
    radio("essenziale", "Soggetto essenziale", false), radio("importante", "Soggetto importante", true)),
  el("button", { type: "submit", class: "primario", text: "Aggiungi cliente" }));

  const righe = ui.stato.clienti.map((c) => {
    const r = F.riepilogo(ui.stato, c.codice);
    const gap = r.reduce((n, a) => n + a.mancanti, 0);
    const attivo = c.codice === ui.cliente;
    return el("tr", {},
      el("td", {}, el("span", { class: "mono", text: c.codice })),
      el("td", { text: c.nome }),
      el("td", { text: F.TIPI_SOGGETTO[c.tipo] }),
      el("td", { text: String(F.evidenzeDi(ui.stato, c.codice).length) }),
      el("td", {}, gap ? el("span", { class: "stato manca", text: `${gap} gap da colmare` }) : el("span", { class: "stato ok", text: "Nessun gap" })),
      el("td", {}, el("button", {
        type: "button", class: attivo ? "primario" : "secondario", "aria-pressed": attivo ? "true" : "false",
        onclick: () => { ui.cliente = c.codice; mostra("misure"); },
        text: attivo ? "Selezionato: apri misure" : "Seleziona",
      })));
  });

  s.replaceChildren(
    titolo("clienti", "Clienti"),
    el("p", { class: "intro", text: "Per ogni cliente il consulente raccoglie le evidenze delle misure di sicurezza di base e prepara il fascicolo per l'audit." }),
    el("p", { id: "avviso-clienti", class: "aiuto", "aria-live": "polite" }),
    ui.stato.clienti.length
      ? el("div", { class: "tabella-wrap" }, el("table", {},
        el("caption", { class: "aiuto", text: "Clienti di questo browser" }),
        el("thead", {}, el("tr", {}, ["Codice", "Nome", "Soggetto", "Evidenze", "Stato", "Azione"].map((t) => el("th", { scope: "col", text: t })))),
        el("tbody", {}, righe)))
      : el("p", { text: "Nessun cliente ancora." }),
    form,
  );
}

// ---------- Misure ----------
function disegnaMisure() {
  const s = $("#sezione-misure");
  const c = clienteAttivo();
  if (!c) { s.replaceChildren(titolo("misure", "Misure di sicurezza di base"), senzaCliente()); return; }
  const r = F.riepilogo(ui.stato, c.codice);
  const gap = r.reduce((n, a) => n + a.mancanti, 0);
  const totale = r.reduce((n, a) => n + a.misure.length, 0);
  const scaduti = r.reduce((n, a) => n + a.scaduti, 0);
  const entro30 = r.reduce((n, a) => n + a.entro30, 0);

  const scelta = el("select", { id: "misura", required: true },
    r.map((a) => el("optgroup", { label: a.nome }, a.misure.map((m, i) => el("option", { value: `${a.codice}|${i}`, text: m.misura })))));
  const file = el("input", { type: "file", id: "file-evidenza", required: true });
  const radioTipo = (valore) => el("label", {},
    el("input", { type: "radio", name: "tipo-documento", value: valore, required: true }), F.TIPI_DOCUMENTO[valore]);
  const tipi = el("fieldset", {}, el("legend", { text: "Tipo di documento" }), radioTipo("strategico"), radioTipo("tecnico"),
    el("p", { class: "aiuto", text: "Riferimento: FAQ ACN ODA.8–ODA.12." }));
  const dataApprovazione = el("input", { type: "date", id: "data-approvazione", max: F.giornoLocale() });
  const campoData = el("div", { class: "campo", hidden: true },
    el("label", { for: "data-approvazione", text: "Data di approvazione" }), dataApprovazione,
    el("p", { class: "aiuto", text: "Resta solo in questo browser e nella ricevuta: nel registro va solo l'impronta." }));
  const responsabile = el("input", {
    type: "text", id: "responsabile", maxlength: String(F.MAX_RESPONSABILE), autocomplete: "off", placeholder: "es. Responsabile IT, DPO",
  });
  const riesame = el("input", { type: "date", id: "prossimo-riesame", required: true, min: F.giornoLocale(), value: F.traDodiciMesi() });
  const campiRiesame = [
    el("div", { class: "campo" }, el("label", { for: "responsabile", text: "Responsabile (ruolo o nome, facoltativo)" }), responsabile,
      el("p", { class: "aiuto", text: "Meglio indicare un ruolo: cambia meno delle persone ed evita dati personali. Il responsabile resta in questo browser, nella ricevuta e negli export: nel registro va solo l'impronta." })),
    el("div", { class: "campo" }, el("label", { for: "prossimo-riesame", text: "Prossimo riesame" }), riesame,
      el("p", { class: "aiuto", text: "Proposto tra 12 mesi, modificabile." })),
  ];
  const tipoScelto = () => tipi.querySelector("input[name=tipo-documento]:checked")?.value ?? null;
  const mostraData = () => { const s = tipoScelto() === "strategico"; campoData.hidden = !s; dataApprovazione.required = s; };
  // La scelta non registrata resta anche cambiando scheda (il campo file si ricrea a ogni disegno).
  const bozza = ui.bozza?.cliente === c.codice ? ui.bozza : null;
  const ricorda = (campi) => {
    ui.bozza = { ...(ui.bozza?.cliente === c.codice ? ui.bozza : { cliente: c.codice, misura: scelta.value, file: null }), ...campi };
  };
  const notaBozza = el("p", { class: "aiuto", "aria-live": "polite" });
  const notaVersione = el("p", { class: "aiuto", "aria-live": "polite" });
  const misuraScelta = () => {
    const [area, i] = scelta.value.split("|");
    return { area, misura: F.AREE.find((a) => a.codice === area).misure[Number(i)] };
  };
  const fileScelto = () => file.files[0] ?? (ui.bozza?.cliente === c.codice ? ui.bozza.file : null) ?? null;
  const aggiornaVersione = () => {
    const f = fileScelto();
    if (!f) { notaVersione.textContent = ""; return; }
    const n = F.prossimaVersione(ui.stato, { cliente: c.codice, ...misuraScelta(), documento: f.name });
    notaVersione.textContent = n === 1
      ? `Prima versione di «${f.name}» per questa misura (v1).`
      : `Sarà registrata come v${n} di «${f.name}» per questa misura.`;
  };
  if (bozza) {
    scelta.value = bozza.misura;
    if (bozza.file) {
      try { const dt = new DataTransfer(); dt.items.add(bozza.file); file.files = dt.files; } catch { /* browser senza DataTransfer */ }
      if (!file.files.length) { file.required = false; notaBozza.textContent = `File scelto: ${bozza.file.name}`; }
    }
    if (bozza.tipo) { const r = tipi.querySelector(`input[value=${bozza.tipo}]`); if (r) r.checked = true; }
    if (bozza.data) dataApprovazione.value = bozza.data;
    if (bozza.responsabile !== undefined) responsabile.value = bozza.responsabile;
    if (bozza.riesame !== undefined) riesame.value = bozza.riesame;
    mostraData();
  }
  aggiornaVersione();
  scelta.addEventListener("change", () => { ricorda({ misura: scelta.value }); aggiornaVersione(); });
  file.addEventListener("change", () => { notaBozza.textContent = ""; file.required = true; ricorda({ file: file.files[0] ?? null }); aggiornaVersione(); });
  tipi.addEventListener("change", () => { mostraData(); ricorda({ tipo: tipoScelto() }); });
  dataApprovazione.addEventListener("change", () => ricorda({ data: dataApprovazione.value }));
  responsabile.addEventListener("input", () => ricorda({ responsabile: responsabile.value }));
  riesame.addEventListener("change", () => ricorda({ riesame: riesame.value }));
  const esito = el("div", { id: "esito-registrazione", "aria-live": "polite" });
  const invia = el("button", { type: "submit", class: "primario", disabled: !ui.autorizzato || !ui.registro, text: "Registra evidenza" });
  const form = el("form", {
    class: "scheda",
    onsubmit: async (ev) => {
      ev.preventDefault();
      await registraEvidenza({
        ...misuraScelta(), file: fileScelto(), tipoDocumento: tipoScelto(),
        approvatoIl: tipoScelto() === "strategico" ? dataApprovazione.value : undefined,
        responsabile: responsabile.value, prossimoRiesame: riesame.value, esito, invia,
      });
    },
  },
  el("h3", { text: "Registra un'evidenza" }),
  el("div", { class: "campo" }, el("label", { for: "misura", text: "Misura" }), scelta),
  tipi,
  campoData,
  campiRiesame,
  el("div", { class: "campo" },
    el("label", { for: "file-evidenza", text: "Documento di evidenza" }), file, notaBozza, notaVersione,
    el("p", { class: "aiuto", text: `Il file non viene caricato: il browser ne calcola l'impronta SHA-256 con un sale casuale e invia solo quella. Massimo ${MAX_BYTE / 1024 / 1024} MB. Se registri di nuovo lo stesso nome di file per la stessa misura, diventa una nuova versione.` })),
  invia,
  ui.autorizzato ? "" : el("p", { class: "aiuto", text: "Per registrare accedi con Internet Identity e fatti abilitare (vedi in alto)." }),
  esito);
  if (ui.registrazione?.cliente === c.codice) esito.append(ui.registrazione.nodo);

  const v = F.versioni(ui.stato);
  const aree = r.map((a) => el("section", { class: "area scheda", "aria-labelledby": `area-${a.codice}` },
    el("div", { class: "area-testa" },
      el("h3", { id: `area-${a.codice}`, text: a.nome }),
      el("span", {},
        a.mancanti ? el("span", { class: "stato manca", text: `${a.mancanti} gap da colmare` }) : el("span", { class: "stato ok", text: "Tutte le misure hanno un'evidenza" }),
        contiRiesame(a.scaduti, a.entro30))),
    el("ul", { class: "misure" }, a.misure.map((m, i) => el("li", {},
      el("span", {}, m.misura),
      el("span", {},
        m.evidenze.length
          ? el("span", { class: "stato ok", text: `Evidenza registrata · v${v.get(m.evidenze.at(-1))} · evento ${m.evidenze.at(-1).ricevuta.id}` })
          : el("span", { class: "stato manca", text: "Manca" }),
        m.evidenze.length && m.riesame ? [" ", etichettaRiesame(m.riesame)] : null,
        m.evidenze.length && !m.riesame ? [" ", el("span", { class: "aiuto", text: "Riesame non indicato" })] : null,
        " ",
        el("button", {
          type: "button", class: "secondario", "aria-label": `Aggiungi evidenza: ${m.misura}`, text: "Aggiungi evidenza",
          onclick: () => { scelta.value = `${a.codice}|${i}`; scelta.dispatchEvent(new Event("change")); file.focus(); form.scrollIntoView({ block: "start" }); },
        })))))));

  s.replaceChildren(
    titolo("misure", "Misure di sicurezza di base"),
    el("p", { class: "intro" }, "Cliente: ", el("strong", { text: etichettaCliente(c) })),
    el("p", {}, `${totale - gap} ${totale - gap === 1 ? "misura" : "misure"} su ${totale} con evidenza registrata. `,
      gap ? el("span", { class: "stato manca", text: `${gap} gap da colmare` }) : el("span", { class: "stato ok", text: "Nessun gap" }),
      contiRiesame(scaduti, entro30)),
    el("p", { class: "aiuto", text: "Aree e misure di esempio, non codici ufficiali." }),
    form,
    ...aree, // replaceChildren non appiattisce gli array
  );
}

async function registraEvidenza({ area, misura, file, tipoDocumento, approvatoIl, responsabile, prossimoRiesame, esito, invia }) {
  const c = clienteAttivo();
  if (!file) return;
  invia.disabled = true;
  esito.replaceChildren(el("p", { text: "Lettura del file nel browser…" }));
  try {
    F.controllaTipo(tipoDocumento, approvatoIl); // prima di leggere il file (F.registraEvidenza li ripete)
    F.controllaRiesame(responsabile, prossimoRiesame);
    if (file.size > MAX_BYTE) throw new Error(`file troppo grande per la demo (massimo ${MAX_BYTE / 1024 / 1024} MB)`);
    const contenuto = new Uint8Array(await file.arrayBuffer());
    esito.replaceChildren(el("p", { text: "Calcolo dell'impronta e registrazione nel registro…" }));
    const { evidenza, ricevuta, registrazione: reg, versione } = await F.registraEvidenza(ui.stato, {
      registro: ui.registro, canister: REGISTRO_ID, cliente: c.codice, area, misura, documento: file.name, contenuto,
      tipoDocumento, approvatoIl, responsabile, prossimoRiesame,
    });
    const salvato = F.salva(memoria, ui.stato);
    scarica(`${file.name}.ricevuta.json`, jsonConInteri(ricevuta), "application/json");
    const nodo = el("div", { class: "esito ok", role: "status" },
      el("h3", { text: "Evidenza registrata" }),
      dati([
        ["Misura", `${F.nomeArea(area)} · ${misura}`],
        ["Documento", file.name],
        ["Tipo", tipoTesto(evidenza)],
        ["Versione", `v${versione}`],
        ["Responsabile", evidenza.responsabile ?? "Non indicato"],
        ["Prossimo riesame", giorno(evidenza.prossimoRiesame)],
        ["Numero di evento", String(reg.id)],
        ["Data", data(daNs(reg.timestamp))],
        ["Impronta", impronta(ricevuta.impronta, true)],
      ]),
      el("p", { class: "aiuto", text: "Ricevuta scaricata. Contiene il sale segreto: conservala insieme al documento e non condividerla." }),
      salvato ? "" : el("p", { class: "aiuto", text: "Attenzione: questo browser non ha salvato il fascicolo. Per verificare servirà la ricevuta." }));
    ui.registrazione = { cliente: c.codice, nodo };
    ui.bozza = null;
    disegnaMisure();
    $("#esito-registrazione")?.focus?.();
  } catch (err) {
    esito.replaceChildren(el("div", { class: "esito ko", role: "alert" },
      el("h3", { text: "Registrazione non riuscita" }), el("p", { text: messaggioErrore(err) })));
    invia.disabled = !ui.autorizzato;
  }
}

// ---------- Verifica ----------
function disegnaVerifica() {
  const s = $("#sezione-verifica");
  const tutte = ui.stato.evidenze;
  const v = F.versioni(ui.stato);
  const scelta = el("select", { id: "evidenza", required: true },
    el("option", { value: "", text: tutte.length ? "Scegli un'evidenza del fascicolo" : "Nessuna evidenza nel fascicolo di questo browser" }),
    ui.stato.clienti.map((c) => {
      const ev = F.evidenzeDi(ui.stato, c.codice);
      return ev.length ? el("optgroup", { label: `${c.codice} · ${c.nome}` }, ev.map((e) => el("option", {
        value: String(ui.stato.evidenze.indexOf(e)),
        text: `${F.nomeArea(e.area)} · ${e.misura} · ${e.documento} v${v.get(e)} (evento ${e.ricevuta.id})`,
      }))) : null;
    }),
    el("option", { value: "ricevuta", text: "Uso una ricevuta (.json)" }));
  const fileRicevuta = el("input", { type: "file", id: "file-ricevuta", accept: ".json,application/json" });
  const campoRicevuta = el("div", { class: "campo", hidden: true },
    el("label", { for: "file-ricevuta", text: "Ricevuta" }), fileRicevuta);
  scelta.addEventListener("change", () => { campoRicevuta.hidden = scelta.value !== "ricevuta"; });
  const file = el("input", { type: "file", id: "file-verifica", required: true });
  const esito = el("div", { id: "esito-verifica", "aria-live": "polite" });
  const invia = el("button", { type: "submit", class: "primario", disabled: !ui.registro, text: "Verifica" });
  const form = el("form", {
    class: "scheda",
    onsubmit: async (ev) => {
      ev.preventDefault();
      await verificaEvidenza({ scelta: scelta.value, fileRicevuta: fileRicevuta.files[0], file: file.files[0], esito, invia });
    },
  },
  el("div", { class: "campo" }, el("label", { for: "evidenza", text: "Evidenza da verificare" }), scelta),
  campoRicevuta,
  el("div", { class: "campo" },
    el("label", { for: "file-verifica", text: "Documento da verificare" }), file,
    el("p", { class: "aiuto", text: "Ricarica il documento: il browser ricalcola l'impronta con il sale dell'evidenza e la confronta con quella registrata. Il file non viene caricato." })),
  invia);
  if (ui.verifica) esito.append(...ui.verifica.nodi);

  s.replaceChildren(
    titolo("verifica", "Verifica"),
    el("p", { class: "intro", text: "Controlla che un documento sia identico a quello registrato: impronta ricalcolata, prova dell'evento e firma della rete verificate nel browser." }),
    form,
    esito,
  );
}

async function verificaEvidenza({ scelta, fileRicevuta, file, esito, invia }) {
  invia.disabled = true;
  esito.replaceChildren(el("p", { text: "Verifica in corso…" }));
  try {
    let ricevuta;
    if (scelta === "ricevuta") {
      if (!fileRicevuta) throw new Error("scegli il file della ricevuta");
      ricevuta = leggiRicevuta(await fileRicevuta.text());
    } else if (scelta !== "") {
      ricevuta = ui.stato.evidenze[Number(scelta)].ricevuta;
    } else throw new Error("scegli un'evidenza");
    if (ricevuta.canister !== REGISTRO_ID) throw new Error(`la ricevuta è di un altro registro (${ricevuta.canister})`);
    if (!file) throw new Error("scegli il documento da verificare");
    if (file.size > MAX_BYTE) throw new Error(`file troppo grande per la demo (massimo ${MAX_BYTE / 1024 / 1024} MB)`);
    const r = await verificaDocumento({
      registro: ui.registro, rootKey: ui.rootKey, ricevuta, contenuto: new Uint8Array(await file.arrayBuffer()),
    });
    const catena = r.prova && r.esito !== "estranea" ? await catenaAttorno(ui.registro, ricevuta.id) : null;
    ui.verifica = { nodi: [nodoEsito(r, ricevuta, file.name), catena ? nodoCatena(catena) : ""].filter(Boolean) };
  } catch (err) {
    ui.verifica = { nodi: [el("div", { class: "esito ko", role: "alert" },
      el("h3", { text: "Verifica non eseguita" }), el("p", { text: messaggioErrore(err) }))] };
  }
  esito.replaceChildren(...ui.verifica.nodi);
  invia.disabled = false;
}

function nodoEsito(r, ricevuta, documento) {
  const id = String(ricevuta.id);
  if (r.esito === "superata") {
    return el("div", { class: "esito ok", role: "status" },
      el("h3", { text: "Verifica superata" }),
      el("p", { text: `Il documento è identico a quello registrato all'evento ${id}, e la registrazione è firmata dalla rete.` }),
      dati([
        ["Documento", documento],
        ["Numero di evento", id],
        ["Registrata il", data(daNs(r.prova.evento.timestamp))],
        ["Firma della rete del", data(r.prova.firmataIl)],
        ["Stato", r.stato === "attiva" ? "Evidenza attiva" : "Evidenza revocata dal registrante"],
        ["Impronta ricalcolata", impronta(r.impronta, true)],
      ]));
  }
  if (r.esito === "estranea") {
    return el("div", { class: "esito ko", role: "alert" },
      el("h3", { text: "Questa ricevuta non appartiene al registro attuale (registro ricreato?)" }),
      el("p", { text: `All'evento ${id} il registro attuale contiene un'altra impronta: la ricevuta è stata emessa da un registro precedente con lo stesso ID, per esempio prima di un riavvio della rete locale. Il documento non è stato giudicato.` }),
      dati([
        ["Impronta nella ricevuta", impronta(ricevuta.impronta, true)],
        [`Impronta registrata all'evento ${id}`, impronta(r.registrata, true)],
      ]));
  }
  if (r.esito === "manomesso") {
    return el("div", { class: "esito ko", role: "alert" },
      el("h3", { text: "Manomesso" }),
      el("p", { text: `Il file non corrisponde all'evidenza registrata all'evento ${id}: è diverso da quello registrato. Basta un solo carattere cambiato per ottenere un'impronta completamente diversa.` }),
      dati([
        ["Documento caricato", documento],
        ["Impronta registrata", impronta(r.registrata, true)],
        ["Impronta del file caricato", impronta(r.impronta, true)],
        ["Registrazione originale", `evento ${id}, ${data(daNs(r.prova.evento.timestamp))}, firmata dalla rete`],
      ]));
  }
  return el("div", { class: "esito ko", role: "alert" },
    el("h3", { text: "Verifica non superata" }),
    el("p", { text: r.motivo }),
    dati([["Impronta del file caricato", impronta(r.impronta, true)]]));
}

function nodoCatena(k) {
  const anello = (titoloAnello, e, vuoto, corrente = false) => el("div", { class: corrente ? "anello corrente" : "anello" },
    el("h4", { text: titoloAnello }),
    e ? [
      el("p", {}, `Evento ${e.id} · ${e.tipo === "registrata" ? "registrazione" : "revoca"}`),
      el("p", {}, formatoData.format(daNs(e.timestamp))),
      el("p", {}, "Impronta ", impronta(e.impronta)),
      el("p", {}, "Hash dell'evento ", impronta(hexDi(e.entryHash))),
    ] : el("p", { class: "aiuto", text: vuoto }));
  const legame = (ok, testoOk, testoKo) => el("p", { class: ok ? "legame ok" : "legame ko", text: ok ? testoOk : testoKo });
  return el("section", { class: "scheda", "aria-labelledby": "titolo-catena" },
    el("h3", { id: "titolo-catena", text: "Catena del registro" }),
    el("p", { class: "aiuto", text: "Ogni evento contiene l'hash del precedente: per cambiarne uno bisognerebbe riscrivere tutti quelli successivi." }),
    el("div", { class: "catena" },
      anello("Evento precedente", k.precedente, "Nessun evento precedente: è l'inizio del registro."),
      anello("Questo evento", k.evento, "", true),
      anello("Evento successivo", k.successivo, "Nessun evento successivo: per ora è l'ultimo.")),
    legame(k.collegatoPrima, "Collegato all'evento precedente", "Collegamento con l'evento precedente non valido"),
    k.collegatoDopo === null ? "" : legame(k.collegatoDopo, "Collegato all'evento successivo", "Collegamento con l'evento successivo non valido"),
    legame(k.integri, "Hash degli eventi ricalcolati: corrispondono", "Hash di almeno un evento non corrispondente"));
}

// ---------- Fascicolo ----------
function disegnaFascicolo() {
  const s = $("#sezione-fascicolo");
  const c = clienteAttivo();
  if (!c) { s.replaceChildren(titolo("fascicolo", "Fascicolo per l'audit"), senzaCliente()); return; }
  const r = F.riepilogo(ui.stato, c.codice);
  const avviso = el("p", { class: "aiuto", "aria-live": "polite" });
  const nEv = F.evidenzeDi(ui.stato, c.codice).length;

  const csv = el("button", {
    type: "button", class: "secondario", disabled: !nEv, text: "Esporta CSV (senza sali)",
    onclick: () => { scarica(`fascicolo-${c.codice}.csv`, F.esportaCSV(ui.stato, c.codice), "text/csv"); avviso.textContent = "CSV esportato."; },
  });
  const json = el("button", {
    type: "button", class: "secondario", disabled: !nEv || !ui.registro, text: "Esporta JSON (con sali e prove)",
    onclick: async () => {
      json.disabled = true;
      avviso.textContent = "Raccolta delle prove dal registro…";
      try {
        const prove = new Map();
        for (const e of F.evidenzeDi(ui.stato, c.codice)) {
          const p = await ui.registro.provaEvento(e.ricevuta.id);
          if (!p) throw new Error(`prova dell'evento ${e.ricevuta.id} non disponibile`);
          prove.set(e.ricevuta.id, p);
        }
        scarica(`fascicolo-${c.codice}.json`, F.esportaJSON(ui.stato, c.codice, { canister: REGISTRO_ID, rootKey: ui.rootKey, prove }), "application/json");
        avviso.textContent = "JSON esportato. Contiene i sali segreti: non condividerlo.";
      } catch (err) { avviso.textContent = "Esportazione non riuscita: " + messaggioErrore(err); }
      json.disabled = false;
    },
  });

  // Una riga per documento con l'ultima versione; la cronologia elenca tutte le versioni.
  const v = F.versioni(ui.stato);
  const cronologia = (versioni) => versioni.length < 2 ? "" : el("details", { class: "cronologia" },
    el("summary", { text: `Cronologia (${versioni.length} versioni)` }),
    el("ol", {}, versioni.map((e) => el("li", { value: String(v.get(e)) },
      `v${v.get(e)} · ${formatoData.format(daNs(e.ricevuta.timestamp_ns))} · evento ${e.ricevuta.id}`))));
  const aree = r.map((a) => el("section", { class: "area", "aria-labelledby": `fasc-${a.codice}` },
    el("div", { class: "area-testa" },
      el("h3", { id: `fasc-${a.codice}`, text: a.nome }),
      a.mancanti ? el("span", { class: "stato manca", text: `${a.mancanti} gap da colmare` }) : el("span", { class: "stato ok", text: "Completa" })),
    el("div", { class: "tabella-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, ["Misura", "Documento", "Versione", "Evento", "Registrata il", "Impronta", "Responsabile", "Prossimo riesame"]
        .map((t) => el("th", { scope: "col", text: t })))),
      el("tbody", {}, a.misure.flatMap((m) => m.evidenze.length
        ? F.documentiDi(m.evidenze).map(({ versioni }) => {
          const e = versioni.at(-1);
          return el("tr", {},
            el("td", { text: m.misura }),
            el("td", {}, e.documento, el("span", { class: "sotto", text: tipoTesto(e) })),
            el("td", {}, `v${v.get(e)}`, cronologia(versioni)),
            el("td", { text: String(e.ricevuta.id) }),
            el("td", { text: formatoData.format(daNs(e.ricevuta.timestamp_ns)) }), el("td", {}, impronta(e.ricevuta.impronta)),
            el("td", { text: e.responsabile ?? "Non indicato" }),
            el("td", {}, e.prossimoRiesame ? giorno(e.prossimoRiesame) : "Non indicato",
              e.prossimoRiesame && F.statoRiesame(e.prossimoRiesame) !== "ok" ? el("span", { class: "sotto" }, etichettaRiesame(F.statoRiesame(e.prossimoRiesame))) : null));
        })
        : [el("tr", {}, el("td", { text: m.misura }), el("td", { colspan: "7" },el("span", { class: "stato manca", text: "Manca: gap da colmare" })))]))))));

  s.replaceChildren(
    titolo("fascicolo", "Fascicolo per l'audit"),
    el("p", { class: "intro" }, "Registro delle evidenze di ", el("strong", { text: etichettaCliente(c) }), ", per area."),
    el("div", { class: "scheda" },
      el("h3", { text: "Esporta" }),
      el("p", { text: "CSV per l'audit: un'evidenza per riga, senza sali. Ogni riga si verifica anche da terminale con:" }),
      el("p", {}, el("code", { text: `node scripts/verifica.mjs --canister ${REGISTRO_ID} --evento <numero>` })),
      el("p", { text: "JSON di conservazione: ricevute con i sali e prova di ogni evento firmata dalla rete, verificabile anche senza collegamento al registro." }),
      el("p", {}, el("strong", { text: "Attenzione: " }), F.AVVISO_ROOT_KEY_LOCALE),
      el("div", { class: "azioni" }, csv, json),
      avviso),
    ...aree, // replaceChildren non appiattisce gli array
  );
}

// ---------- avvio ----------
async function avvia() {
  for (const b of document.querySelectorAll("[data-sezione]")) b.addEventListener("click", () => mostra(b.dataset.sezione));
  preparaTema();
  disegnaAzzera();
  mostra("clienti", { fuoco: false });
  const env = safeGetCanisterEnv();
  if (!env?.IC_ROOT_KEY) {
    ui.errore = "Apri la pagina dal canister della demo sulla rete locale (manca il cookie ic_env con la chiave della rete).";
    disegnaIdentita();
    return;
  }
  ui.rootKey = env.IC_ROOT_KEY;
  rimuoviChiaveVecchia(memoria);
  ui.accesso = creaAccesso();
  ui.accesso.subscribe(() => { collegaIdentita(); });
  await collegaIdentita();
}

avvia();

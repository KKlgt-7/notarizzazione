// Tema scelto (chiaro/scuro), applicato prima del disegno della pagina. Senza scelta salvata
// vale prefers-color-scheme (in stile.css). Script esterno perche' la CSP vieta quelli inline.
try {
  var t = window.localStorage.getItem("cybervault-demo:tema");
  if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
} catch (e) { /* memoria non disponibile: si segue il sistema */ }

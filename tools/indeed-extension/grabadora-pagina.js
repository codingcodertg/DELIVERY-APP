/*
 * 0.7.5 «Grabar descarga manual»: corre en el MUNDO DE LA PÁGINA (como captura-pagina.js) en *.indeed.com. No hace NADA
 * hasta que content.js lo enciende con el evento «rtg-grabar» (30 s). Mientras está encendido solo OBSERVA y avisa a
 * content.js con el evento «rtg-grabacion» (detail = JSON): fetch/XHR (método, URL, status, content-type), window.open,
 * clics/dispatch en <a> (download/target), URL.createObjectURL (tipo y tamaño del blob). content.js quita valores de
 * query, ids y datos personales antes de mostrar nada. No bloquea ni cambia nada de la página.
 */
(function () {
  if (window.__rtgGrabadora) return;
  window.__rtgGrabadora = true;
  let hasta = 0;
  const activa = () => Date.now() < hasta;
  document.addEventListener("rtg-grabar", (e) => {
    const ms = Number(e && e.detail);
    hasta = Number.isFinite(ms) && ms > 0 && ms <= 120000 ? Date.now() + ms : 0;
  });
  function avisa(o) {
    try { document.dispatchEvent(new CustomEvent("rtg-grabacion", { detail: JSON.stringify({ ...o, en: Date.now() }) })); } catch { /* nada */ }
  }
  const urlDe = (x) => { try { return typeof x === "string" ? x : x && x.url ? x.url : String(x); } catch { return "?"; } };

  const fetchOriginal = window.fetch;
  window.fetch = function (entrada, opciones) {
    const p = fetchOriginal.apply(this, arguments);
    if (activa()) {
      const metodo = (opciones && opciones.method) || (entrada && entrada.method) || "GET";
      const url = urlDe(entrada);
      p.then((res) => avisa({ k: "red", via: "fetch", metodo, url: res.url || url, status: res.status, tipo: res.headers.get("content-type") || "" }),
        () => avisa({ k: "red", via: "fetch", metodo, url, status: "error", tipo: "" }));
    }
    return p;
  };
  const abrir = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (metodo, url) {
    if (activa()) {
      this.addEventListener("loadend", () => {
        try { avisa({ k: "red", via: "xhr", metodo, url: this.responseURL || String(url), status: this.status, tipo: this.getResponseHeader("content-type") || "" }); } catch { /* nada */ }
      });
    }
    return abrir.apply(this, arguments);
  };
  const crear = URL.createObjectURL;
  URL.createObjectURL = function (obj) {
    const u = crear.apply(URL, arguments);
    if (activa()) try { avisa({ k: "blob", tipo: obj && obj.type, tam: obj && obj.size, esBlob: obj instanceof Blob }); } catch { /* nada */ }
    return u;
  };
  const ventana = window.open;
  window.open = function (u) {
    if (activa()) avisa({ k: "open", url: String(u || "") });
    return ventana.apply(this, arguments);
  };
  const ancla = (a, via) => avisa({ k: "ancla", via, url: a.href || "", download: a.hasAttribute("download"), target: a.target || "" });
  const clicA = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (activa()) try { ancla(this, "a.click()"); } catch { /* nada */ }
    return clicA.apply(this, arguments);
  };
  const desp = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function (ev) {
    if (activa()) try { if (this instanceof HTMLAnchorElement && ev && ev.type === "click") ancla(this, "a.dispatchEvent"); } catch { /* nada */ }
    return desp.apply(this, arguments);
  };
})();

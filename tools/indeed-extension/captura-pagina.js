/*
 * Captura del CV en Smart Sourcing (resumes.indeed.com). Corre en el MUNDO DE LA PÁGINA (manifest: world "MAIN",
 * document_start) porque el CV de Indeed solo existe ahí: el menú de descarga de Indeed (sourcing-download-menu) es un
 * botón sin enlace que genera el archivo con fetch/XHR y URL.createObjectURL.
 *
 * NO pulsa nada ni pide nada a la red: solo observa lo que la propia página de Indeed ya generó (cuando el usuario usa
 * la flecha «Download» o cuando el visor carga el CV) y, si es un PDF/DOC/DOCX, deja una referencia blob: de ESTE origen
 * en el atributo data-rtg-cv de <html> y en el evento «rtg-indeed-cv». El content script aislado (content.js) valida el
 * origen, el resumeKey de la URL y los bytes antes de usarla. No ve tokens ni la URL de la respuesta: solo el blob.
 */
(function () {
  if (window.__rtgCapturaCv) return;
  window.__rtgCapturaCv = true;
  const h = location.hostname.toLowerCase();
  if (location.protocol !== "https:" || (h !== "indeed.com" && !h.endsWith(".indeed.com"))) return;

  const RE_TIPO = /application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml|octet-stream)/i;
  const crearUrl = URL.createObjectURL.bind(URL);
  const MAX = 8 * 1024 * 1024;

  // Copia propia del blob (Indeed suele revocar el suyo justo después de descargar): solo la última, nunca revocada
  // por Indeed porque Indeed no conoce esta URL.
  let propia = null;
  function avisa(url) {
    try {
      if (propia && propia !== url) URL.revokeObjectURL(propia);
      propia = url;
      document.documentElement.setAttribute("data-rtg-cv", JSON.stringify({ url, ruta: location.pathname }));
      document.dispatchEvent(new CustomEvent("rtg-indeed-cv", { detail: url }));
    } catch { /* nada */ }
  }

  function deBlob(blob) {
    try {
      if (!(blob instanceof Blob) || !blob.size || blob.size > MAX) return;
      // octet-stream solo cuenta si la firma lo confirma (la valida content.js); aquí basta con el tipo.
      if (!RE_TIPO.test(blob.type || "")) return;
      avisa(crearUrl(blob)); // ya es copia propia
    } catch { /* nada */ }
  }

  // 1) Lo que Indeed convierte en blob: (la descarga del menú suele terminar así).
  URL.createObjectURL = function (obj) {
    const url = crearUrl(obj);
    try {
      if (obj instanceof Blob && obj.size && obj.size <= MAX && RE_TIPO.test(obj.type || "")) avisa(crearUrl(obj));
      // 0.7.0: blob sin tipo (o tipo raro) que por sus primeros bytes es PDF («%PDF»): también cuenta.
      else if (obj instanceof Blob && obj.size && obj.size <= MAX && !/^(image|video|audio|text)\//i.test(obj.type || ""))
        obj.slice(0, 4).arrayBuffer().then((ab) => {
          const b = new Uint8Array(ab);
          if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) avisa(crearUrl(obj));
        }).catch(() => {});
    } catch { /* nada */ }
    return url;
  };

  const deIndeed = (u) => {
    try {
      const x = new URL(u, location.href);
      const hh = x.hostname.toLowerCase();
      return x.protocol === "https:" && (hh === "indeed.com" || hh.endsWith(".indeed.com"));
    } catch {
      return false;
    }
  };

  // 2) Respuestas fetch de *.indeed.com con tipo de documento: se copia el cuerpo a un blob propio.
  const fetchOriginal = window.fetch;
  window.fetch = function (...args) {
    const p = fetchOriginal.apply(this, args);
    p.then((res) => {
      try {
        const tipo = res.headers.get("content-type") || "";
        if (!res.ok || !deIndeed(res.url) || !/pdf|msword|officedocument/i.test(tipo)) return;
        res.clone().blob().then((b) => deBlob(new Blob([b], { type: tipo.split(";")[0].trim() }))).catch(() => {});
      } catch { /* nada */ }
    }, () => {});
    return p;
  };

  // 3) XMLHttpRequest con respuesta blob/arraybuffer de documento.
  const abrir = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (...args) {
    this.addEventListener("load", () => {
      try {
        const tipo = this.getResponseHeader("content-type") || "";
        if (this.status < 200 || this.status >= 300 || !deIndeed(this.responseURL) || !/pdf|msword|officedocument/i.test(tipo)) return;
        const r = this.response;
        if (r instanceof Blob) deBlob(new Blob([r], { type: tipo.split(";")[0].trim() }));
        else if (r instanceof ArrayBuffer) deBlob(new Blob([r], { type: tipo.split(";")[0].trim() }));
      } catch { /* nada */ }
    });
    return abrir.apply(this, args);
  };
})();

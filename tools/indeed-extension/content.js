/*
 * Content script en *.indeed.com (panel con «Copiar diagnóstico» en cualquier página; Enviar solo en un detalle reconocido). Solo actúa cuando el dueño abre el detalle de una conversación o solicitud:
 *   - muestra «Programar llamada», un botón «Enviar a RTG Hub» y «Copiar diagnóstico»;
 *   - NUNCA envía solo (decisión del dueño, dic 2026): un candidato va a RTG Hub únicamente al pulsar «Enviar».
 * No navega ni recorre nada por su cuenta. Única excepción (0.6.0, pedida por el dueño): tras «Enviar» en Messages, el
 * worker abre el perfil enlazado en una pestaña auxiliar en segundo plano; ahí (y solo ahí) se puede pulsar la opción PDF
 * del menú de descarga de Sourcing para que Indeed genere el CV.
 * Nada de esto se escribe en el log: el token vive en chrome.storage y nunca sale de la extensión salvo hacia el hub.
 */
(function () {
  if (window.__rtgIndeedCargado) return;
  window.__rtgIndeedCargado = true;

  const N = globalThis.RTGNucleo;
  const X = globalThis.RTGExtractor;

  let panel = null;
  let enCurso = false;
  // Versiones anteriores tenían «Auto»: se borra la preferencia guardada para que no quede nada encendido.
  try { chrome.storage.local.remove("auto"); } catch { /* sin storage */ }

  // ---------------------------------------------------------------------------
  // Almacenamiento (solo chrome.storage.local)
  // ---------------------------------------------------------------------------
  const extensionViva = () => { try { return !!(chrome && chrome.runtime && chrome.runtime.id && chrome.storage && chrome.storage.local); } catch { return false; } };
  const exigeExtension = () => { if (!extensionViva()) throw new Error("La extensión se actualizó. Recarga esta página (F5) y vuelve a pulsar Enviar."); };
  const leeStorage = (claves) => { exigeExtension(); return new Promise((r) => chrome.storage.local.get(claves, (v) => r(v || {}))); };
  const escribeStorage = (obj) => { exigeExtension(); return new Promise((r) => chrome.storage.local.set(obj, () => r())); };

  // ---------------------------------------------------------------------------
  // Panel flotante (en un shadow root para no pelear con los estilos de Indeed)
  // ---------------------------------------------------------------------------
  function montaPanel() {
    if (panel) return panel;
    const host = document.createElement("div");
    host.id = "rtg-indeed-host";
    const sombra = host.attachShadow({ mode: "open" });
    sombra.innerHTML = `
      <style>
        .caja { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; font: 13px/1.3 system-ui, sans-serif;
          background: #fff; color: #1d2330; border: 1px solid #c9d1de; border-radius: 10px; padding: 10px; width: 230px;
          box-shadow: 0 6px 20px rgba(0,0,0,.18); }
        .fila { display: flex; gap: 6px; align-items: center; margin-top: 6px; }
        button { font: inherit; border: 0; border-radius: 6px; padding: 6px 9px; cursor: pointer; }
        .enviar { background: #1f5fbf; color: #fff; flex: 1; }
        .enviar:disabled { opacity: .6; cursor: wait; }
        .sec { background: #eef2f8; color: #1d2330; }
        .toast { margin-top: 8px; font-size: 12px; white-space: pre-wrap; }
        .oculto { display: none !important; }
        .perfil { display: block; margin-top: 6px; font-size: 12px; font-weight: 600; color: #1f5fbf; }
        .puesto { margin-top: 8px; padding: 6px; border: 1px solid #e1e6ef; border-radius: 8px; background: #f7f9fc; }
        .puesto.revisar { background: #fff6d6; border-color: #e6c34a; }
        .puesto .t { font-weight: 600; font-size: 12px; }
        .puesto .nota { font-size: 11px; color: #5b6475; margin-top: 2px; overflow-wrap: anywhere; }
        .puesto select { font: inherit; font-size: 12px; width: 100%; padding: 2px 4px; border: 1px solid #c9d1de; border-radius: 5px; margin-top: 4px; }
        .llamada { margin-top: 8px; padding: 6px; border: 1px solid #e1e6ef; border-radius: 8px; background: #f7f9fc; }
        .llamada .t { font-weight: 600; font-size: 12px; }
        .llamada .cita { font-size: 11px; color: #5b6475; font-style: italic; margin-top: 2px; overflow-wrap: anywhere; }
        .llamada input[type=date], .llamada input[type=time] { font: inherit; font-size: 12px; padding: 2px 4px; border: 1px solid #c9d1de; border-radius: 5px; min-width: 0; }
        .llamada input[type=date] { flex: 1.3; }
        .llamada input[type=time] { flex: 1; }
        .llamada.apagada input[type=date], .llamada.apagada input[type=time] { opacity: .45; }
        .titulo { display: flex; align-items: center; font-weight: 600; cursor: move; user-select: none; touch-action: none; }
        .titulo span { flex: 1; }
        .min { background: transparent; padding: 0 6px; font-size: 16px; line-height: 1; cursor: pointer; }
        .grab { margin-top: 6px; max-height: 160px; overflow: auto; font: 10px/1.3 ui-monospace, monospace; background: #f3f5f9; border: 1px solid #e1e6ef; border-radius: 6px; padding: 4px; white-space: pre-wrap; overflow-wrap: anywhere; }
        .cola { margin-top: 8px; padding: 6px; border: 1px solid #e1e6ef; border-radius: 8px; background: #f7f9fc; font-size: 11px; }
        .cola .t { font-weight: 600; font-size: 12px; margin-bottom: 2px; }
        .cola #colaL div { overflow-wrap: anywhere; }
        .grabando { background: #c62828 !important; color: #fff !important; }
        .pildora { position: fixed; z-index: 2147483647; background: #1f5fbf; color: #fff; border-radius: 999px;
          padding: 6px 12px; font: 600 12px system-ui, sans-serif; cursor: move; user-select: none; touch-action: none;
          box-shadow: 0 4px 12px rgba(0,0,0,.2); }
      </style>
      <div class="caja">
        <div class="titulo" id="titulo"><span>RTG Hub</span><button class="min" id="min" title="Minimizar">–</button></div>
        <div class="puesto oculto" id="puestoCaja">
          <div class="t">Puesto en RTG Hub</div>
          <div class="nota" id="puestoNota"></div>
          <select id="puesto"></select>
        </div>
        <div class="llamada" id="llamada">
          <div class="t">Programar llamada <span style="font-weight:400;color:#5b6475">(hora de Texas)</span></div>
          <div class="cita" id="cita"></div>
          <div class="fila"><input type="date" id="fecha"><input type="time" id="hora" step="300"></div>
          <div class="fila"><label style="display:flex;gap:4px;align-items:center;cursor:pointer;font-size:12px"><input type="checkbox" id="sinLlamada"> Sin llamada</label></div>
        </div>
        <div class="fila">
          <button class="enviar" id="enviar">Enviar a RTG Hub</button>
        </div>
        <div class="fila">
          <span style="flex:1"></span>
          <button class="sec" id="diag">Copiar diagnóstico</button>
        </div>
        <div class="fila">
          <button class="sec" id="grabar" style="flex:1">Grabar descarga manual</button>
          <button class="sec oculto" id="copiaGrab">Copiar grabación</button>
        </div>
        <div class="grab oculto" id="grab"></div>
        <div class="toast" id="toast"></div>
        <div class="cola oculto" id="cola"><div class="t" id="colaT"></div><div id="colaL"></div><button class="sec" id="colaLimpia" style="margin-top:4px;font-size:11px;padding:3px 6px">Borrar terminados</button></div>
        <a class="perfil oculto" id="perfil" target="_blank" rel="noopener noreferrer">Abrir perfil en RTG Hub</a>
      </div>
      <div class="pildora oculto" id="pildora" title="Abrir RTG Hub">RTG Hub</div>`;
    document.documentElement.appendChild(host);
    panel = {
      host,
      caja: sombra.querySelector(".caja"),
      enviar: sombra.querySelector("#enviar"),
      diag: sombra.querySelector("#diag"),
      toast: sombra.querySelector("#toast"),
      perfil: sombra.querySelector("#perfil"),
      titulo: sombra.querySelector("#titulo"),
      min: sombra.querySelector("#min"),
      pildora: sombra.querySelector("#pildora"),
      llamada: sombra.querySelector("#llamada"),
      puestoCaja: sombra.querySelector("#puestoCaja"),
      puestoNota: sombra.querySelector("#puestoNota"),
      puesto: sombra.querySelector("#puesto"),
      cita: sombra.querySelector("#cita"),
      fecha: sombra.querySelector("#fecha"),
      hora: sombra.querySelector("#hora"),
      sinLlamada: sombra.querySelector("#sinLlamada"),
      grabar: sombra.querySelector("#grabar"),
      copiaGrab: sombra.querySelector("#copiaGrab"),
      grab: sombra.querySelector("#grab"),
      cola: sombra.querySelector("#cola"),
      colaT: sombra.querySelector("#colaT"),
      colaL: sombra.querySelector("#colaL"),
      colaLimpia: sombra.querySelector("#colaLimpia"),
    };
    panel.grabar.addEventListener("click", () => empiezaGrabacion());
    panel.copiaGrab.addEventListener("click", () => copiaTexto(grabacion.join("\n"), "Grabación copiada. Pégala en el chat."));
    panel.puesto.addEventListener("change", () => {
      puestoTocado = true;
      panel.puestoCaja.classList.remove("revisar");
    });
    panel.sinLlamada.addEventListener("change", () => panel.llamada.classList.toggle("apagada", panel.sinLlamada.checked));
    for (const el of [panel.fecha, panel.hora, panel.sinLlamada]) el.addEventListener("input", () => (llamadaTocada = true));
    preparaArrastre();
    panel.enviar.addEventListener("click", () => envia());
    panel.diag.addEventListener("click", copiaDiagnostico);
    return panel;
  }

  // ---------------------------------------------------------------------------
  // Arrastrar (por la barra de título o la píldora), minimizar y recordar la posición
  // ---------------------------------------------------------------------------
  let pos = null; // { x, y } esquina superior izquierda; null = abajo a la derecha (por defecto)
  let minimizado = false;

  function visible() {
    return minimizado ? panel.pildora : panel.caja;
  }

  function aplicaPosicion() {
    panel.caja.classList.toggle("oculto", minimizado);
    panel.pildora.classList.toggle("oculto", !minimizado);
    const el = visible();
    if (!pos) {
      el.style.left = el.style.top = "";
      el.style.right = "16px";
      el.style.bottom = "16px";
      return;
    }
    const r = el.getBoundingClientRect();
    const x = Math.min(Math.max(0, pos.x), Math.max(0, window.innerWidth - r.width));
    const y = Math.min(Math.max(0, pos.y), Math.max(0, window.innerHeight - r.height));
    el.style.right = el.style.bottom = "auto";
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  function preparaArrastre() {
    leeStorage(["panelPos", "panelMin"]).then(({ panelPos, panelMin }) => {
      pos = panelPos && Number.isFinite(panelPos.x) && Number.isFinite(panelPos.y) ? panelPos : null;
      minimizado = !!panelMin;
      aplicaPosicion();
    });
    const arrastra = (asa) => {
      let inicio = null;
      let movio = false;
      asa.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || (e.target && e.target.id === "min")) return;
        const r = visible().getBoundingClientRect();
        inicio = { dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY };
        movio = false;
        asa.setPointerCapture(e.pointerId);
      });
      asa.addEventListener("pointermove", (e) => {
        if (!inicio) return;
        if (Math.abs(e.clientX - inicio.x0) + Math.abs(e.clientY - inicio.y0) > 3) movio = true;
        if (!movio) return;
        pos = { x: e.clientX - inicio.dx, y: e.clientY - inicio.dy };
        aplicaPosicion();
      });
      asa.addEventListener("pointerup", () => {
        if (!inicio) return;
        inicio = null;
        if (movio) escribeStorage({ panelPos: pos });
        else if (asa === panel.pildora) cambiaMinimizado(false);
      });
    };
    arrastra(panel.titulo);
    arrastra(panel.pildora);
    panel.min.addEventListener("click", () => cambiaMinimizado(true));
    window.addEventListener("resize", aplicaPosicion);
  }

  function cambiaMinimizado(valor) {
    minimizado = valor;
    aplicaPosicion();
    escribeStorage({ panelMin: valor });
  }

  // ---------------------------------------------------------------------------
  // «Programar llamada»: se rellena con la hora que pide el candidato; el dueño la corrige o marca «Sin llamada».
  // ---------------------------------------------------------------------------
  let llamadaTocada = false;
  let llamadaDe = "";

  function preparaLlamada(hayDetalle, sourcing = false) {
    if (!panel) return;
    panel.llamada.classList.toggle("oculto", !hayDetalle);
    if (!hayDetalle) return;
    if (sourcing) {
      // Perfil de Sourcing: no hay mensajes del candidato de los que sacar una hora. «Sin llamada» por defecto.
      const quien = location.href;
      if (quien !== llamadaDe) { llamadaDe = quien; llamadaTocada = false; }
      if (llamadaTocada) return;
      panel.fecha.value = panel.hora.value = "";
      panel.sinLlamada.checked = true;
      panel.llamada.classList.add("apagada");
      panel.cita.textContent = "Perfil de Sourcing: elige una hora si quieres agendar llamada.";
      return;
    }
    const enc = X.encabezadoAbierto(document);
    const quien = `${location.href}|${enc ? enc.nombre : ""}`;
    if (quien !== llamadaDe) {
      llamadaDe = quien;
      llamadaTocada = false;
    }
    if (llamadaTocada) return; // no pisar lo que el dueño ya escribió en esta conversación
    const s = N.sugerirLlamada(X.textoParaLlamada(document), new Date());
    panel.fecha.value = s ? s.fecha : "";
    panel.hora.value = s ? s.hora : "";
    panel.sinLlamada.checked = !s;
    panel.llamada.classList.toggle("apagada", !s);
    panel.cita.textContent = s ? `«${s.cita}»` : "El candidato no pide hora. Elige una o deja «Sin llamada».";
  }

  // ---------------------------------------------------------------------------
  // «Puesto en RTG Hub»: el título de Indeed casado con un puesto de Reclutamiento (de él salen las preguntas de la
  // entrevista). Si no es seguro, se pinta en amarillo y Enviar pide confirmarlo.
  // ---------------------------------------------------------------------------
  let puestoTocado = false;
  let confirmadoPuesto = false;
  let puestoDe = "";
  let tituloIndeed = null;
  let puestoSeguro = false;

  // 0.8.1: nonce del trabajo de la pestaña auxiliar (#rtg-aux.<nonce>; sessionStorage por si Indeed redirige y pierde
  // el hash). Va en cada mensaje: el worker descarta los de un perfil anterior de la misma pestaña reutilizada.
  const nonceAux = (() => {
    try {
      const n = N.nonceDeHash(location.hash);
      if (n) { sessionStorage.setItem("__rtgAuxNonce", n); return n; }
      return sessionStorage.getItem("__rtgAuxNonce") || null;
    } catch { return null; }
  })();
  const pideAlServicio = (msg) =>
    new Promise((r) => {
      try {
        chrome.runtime.sendMessage(nonceAux ? { ...msg, nonce: nonceAux } : msg, (res) => r(chrome.runtime.lastError ? null : res));
      } catch {
        r(null);
      }
    });

  async function preparaPuesto(hayDetalle) {
    if (!panel) return;
    if (!hayDetalle) return panel.puestoCaja.classList.add("oculto");
    const enc = X.encabezadoAbierto(document);
    const quien = `${location.href}|${enc ? enc.nombre : ""}`;
    if (quien === puestoDe && puestoTocado) return;
    if (quien !== puestoDe) puestoTocado = false;
    puestoDe = quien;
    tituloIndeed = enc && enc.puesto ? enc.puesto : null;
    const res = await pideAlServicio({ tipo: "puestos" });
    if (!res || !res.ok || !res.puestos.length) return panel.puestoCaja.classList.add("oculto"); // hub viejo o sin token: sin selector
    const { puestoPorTitulo = {} } = await leeStorage(["puestoPorTitulo"]);
    const nombres = res.puestos.map((p) => p.puesto);
    const m = N.mejorPuesto(tituloIndeed || "", nombres, puestoPorTitulo);
    panel.puesto.textContent = "";
    const vacia = document.createElement("option");
    vacia.value = "";
    vacia.textContent = "— Elige el puesto —";
    panel.puesto.appendChild(vacia);
    for (const p of res.puestos) {
      const o = document.createElement("option");
      o.value = p.puesto;
      o.textContent = p.conjunto && p.conjunto !== p.puesto ? `${p.puesto} (preguntas: ${p.conjunto})` : p.puesto;
      panel.puesto.appendChild(o);
    }
    panel.puesto.value = m.puesto || "";
    puestoSeguro = m.seguro;
    panel.puestoCaja.classList.remove("oculto");
    panel.puestoCaja.classList.toggle("revisar", !m.seguro);
    panel.puestoNota.textContent = tituloIndeed
      ? `Indeed: «${tituloIndeed}»${m.seguro ? "" : " · revisa el puesto antes de enviar"}`
      : "Indeed no muestra el puesto: elígelo.";
  }

  function muestraToast(texto) {
    if (!panel) return;
    panel.toast.textContent = texto;
  }

  /** Enlace «Abrir perfil en RTG Hub» (pestaña nueva); null lo esconde. Solo URLs que arma enlacePerfil. */
  function muestraPerfil(url) {
    if (!panel) return;
    if (url) panel.perfil.href = url;
    else panel.perfil.removeAttribute("href");
    panel.perfil.classList.toggle("oculto", !url);
  }

  async function copiaDiagnostico() {
    const lineas = X.diagnostico(document).split("\n");
    const dd = await pideAlServicio({ tipo: "diagDescargas" });
    lineas.splice(3, 0, (dd && typeof dd.linea === "string" ? dd.linea : "Descargas de Indeed vistas: ? (sin respuesta del worker)").slice(0, 400));
    const texto = lineas.join("\n");
    try {
      await navigator.clipboard.writeText(texto);
      muestraToast("Diagnóstico copiado. Pégalo en el chat.");
    } catch {
      // Respaldo para páginas que no dejan usar el portapapeles directamente.
      const ta = document.createElement("textarea");
      ta.value = texto;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      muestraToast(ok ? "Diagnóstico copiado. Pégalo en el chat." : "No pude copiar. Revisa los permisos del portapapeles.");
    }
  }

  // ---------------------------------------------------------------------------
  // 0.7.5: «Grabar descarga manual» (30 s) y respaldo «descárgalo tú y lo adjunto» (60 s tras un fallo).
  // Todo lo que se graba pasa por N.enmascara / N.lineaRed / N.rutaSegura: sin valores de query, ids ni datos personales.
  // ---------------------------------------------------------------------------
  const GRABA_MS = 30000;
  const MANUAL_MS = 60000;
  let grabacion = [];
  let grabaHasta = 0;
  let grabaInicio = 0;
  let ultimoExternalId = null; // el último candidato enviado desde esta pestaña
  let ultimaUrlPerfil = null; // 0.8.2: el perfil de ese candidato (para comprobar de quién es una descarga manual)

  async function copiaTexto(texto, ok) {
    try {
      await navigator.clipboard.writeText(texto);
      muestraToast(ok);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = texto;
      document.body.appendChild(ta);
      ta.select();
      const bien = document.execCommand("copy");
      ta.remove();
      muestraToast(bien ? ok : "No pude copiar. Revisa los permisos del portapapeles.");
    }
  }

  const nombresVisibles = () => {
    const enc = X.encabezadoAbierto(document);
    return [enc && enc.nombre, X.nombreSourcing(document)].filter(Boolean);
  };

  function anota(linea) {
    if (!panel || !grabaInicio) return;
    const t = ((Date.now() - grabaInicio) / 1000).toFixed(1);
    grabacion.push(`+${t}s ${String(linea).slice(0, 300)}`);
    if (grabacion.length > 250) grabacion.splice(1, grabacion.length - 250);
    panel.grab.textContent = grabacion.join("\n");
    panel.grab.scrollTop = panel.grab.scrollHeight;
  }

  const grabando = () => Date.now() < grabaHasta;

  function candidatoActual() {
    if (ultimoExternalId) return ultimoExternalId;
    const clave = N.resumeKeyDeUrl(location.href);
    return clave ? `src-${clave}` : null;
  }

  async function empiezaGrabacion() {
    montaPanel();
    grabacion = [];
    grabaInicio = Date.now();
    grabaHasta = grabaInicio + GRABA_MS;
    panel.grab.classList.remove("oculto");
    panel.copiaGrab.classList.remove("oculto");
    panel.grabar.classList.add("grabando");
    const ext = candidatoActual();
    anota(`[v${chrome.runtime.getManifest().version}] grabación en ${N.rutaSegura(location.href)} ?${N.clavesDeParametros(location.search)} · candidato: ${ext ? "sí" : "ninguno (solo se graba)"}`);
    document.dispatchEvent(new CustomEvent("rtg-grabar", { detail: GRABA_MS }));
    const r = await pideAlServicio({ tipo: "armaManual", externalId: ext, url: ultimaUrlPerfil, ms: GRABA_MS, grabar: true });
    if (!r || !r.ok) anota("aviso: el worker no armó las descargas (recarga la extensión)");
    muestraToast(`Grabando 30 s: pulsa ahora la descarga de Indeed como siempre.${ext ? " Si baja un PDF del perfil de este candidato, se lo adjunto." : ""}`);
    const tick = setInterval(() => {
      const quedan = Math.ceil((grabaHasta - Date.now()) / 1000);
      if (quedan > 0) { panel.grabar.textContent = `Grabando… ${quedan} s`; return; }
      clearInterval(tick);
      panel.grabar.textContent = "Grabar descarga manual";
      panel.grabar.classList.remove("grabando");
      anota("fin de la grabación");
      muestraToast("Grabación lista: pulsa «Copiar grabación» y pégala en el chat.");
    }, 500);
  }

  // Lo que ve la página (grabadora-pagina.js, mundo MAIN). Se limpia aquí.
  document.addEventListener("rtg-grabacion", (e) => {
    if (!grabando()) return;
    let o;
    try { o = JSON.parse(e.detail); } catch { return; }
    if (!o || typeof o !== "object") return;
    if (o.k === "red") anota(N.lineaRed(o));
    else if (o.k === "blob") anota(`URL.createObjectURL ${o.esBlob ? "Blob" : "objeto"} tipo=${String(o.tipo || "-").replace(/[^A-Za-z0-9.+\/-]/g, "").slice(0, 60)} tamaño=${Number(o.tam) || 0} B`);
    else if (o.k === "open") anota(`window.open ${String(o.url).startsWith("blob:") ? N.rutaSegura(o.url) : N.lineaRed({ via: "→", metodo: "", url: o.url, status: "", tipo: "" })}`);
    else if (o.k === "ancla") anota(`${o.via} <a>${o.download ? " download" : ""}${o.target ? ` target=${String(o.target).slice(0, 12)}` : ""} ${String(o.url).startsWith("blob:") ? N.rutaSegura(o.url) : N.rutaSegura(o.url, location.href)}`);
  });

  /** Ruta DOM del elemento pulsado: tag, role, data-testid, aria-*, texto enmascarado; 4 niveles hacia arriba. */
  function describeElemento(el) {
    const nombres = nombresVisibles();
    const partes = [];
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 4; n = n.parentElement, i++) {
      const at = [];
      for (const a of ["role", "data-testid", "aria-label", "aria-haspopup", "aria-expanded", "aria-controls", "type", "download", "target"]) {
        const v = n.getAttribute(a);
        if (v !== null) at.push(`${a}=${a === "aria-controls" ? "…" : N.enmascara(v, nombres).slice(0, 40)}`);
      }
      if (n.tagName === "A" && n.getAttribute("href")) at.push(`href=${N.rutaSegura(n.getAttribute("href"), location.href)}`);
      const txt = i === 0 ? N.enmascara(n.innerText || n.textContent || "", nombres) : "";
      partes.push(`<${n.tagName.toLowerCase()}${at.length ? " " + at.join(" ") : ""}>${txt ? ` «${txt}»` : ""}`);
    }
    return partes.join(" ⟵ ");
  }

  const opcionesVisibles = () =>
    [...document.querySelectorAll("[role='menu'] [role='menuitem'], [role='menuitem'], [role='listbox'] [role='option'], [role='option']")]
      .filter((x) => !x.closest("#rtg-indeed-host") && x.getClientRects().length);

  document.addEventListener("click", (e) => {
    if (!grabando() || (panel && e.composedPath().includes(panel.host))) return;
    const el = e.target;
    if (!el || el.nodeType !== 1) return;
    const antes = opcionesVisibles().length;
    anota(`clic ${describeElemento(el)}`);
    setTimeout(() => {
      const ops = opcionesVisibles();
      if (ops.length && ops.length !== antes) {
        const nombres = nombresVisibles();
        anota(`  → menú con ${ops.length} opciones: ${ops.slice(0, 8).map((o) => `«${N.enmascara(o.innerText || o.textContent || "", nombres).slice(0, 30)}»`).join(", ")}${antes ? ` (antes había ${antes}: posible segundo nivel)` : ""}`);
      }
    }, 700);
  }, true);

  // Mensajes del worker: líneas de descargas para la grabación y el resultado del respaldo manual.
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || sender.id !== chrome.runtime.id || sender.tab) return false;
    if (msg.tipo === "grabaLinea" && typeof msg.linea === "string") anota(`chrome.downloads: ${msg.linea}`);
    if (msg.tipo === "cvManual" && msg.resultado) {
      anota(`respaldo manual: ${N.textoDeCv(msg.resultado)}`);
      const ok = msg.resultado.result === "saved" || msg.resultado.result === "exists";
      muestraToast(`${ok ? "" : "No se pudo adjuntar la descarga: "}${N.textoDeCv(msg.resultado)}${msg.resultado.result === "saved" ? " · borré el duplicado de Descargas" : " · el archivo sigue en Descargas"}`);
    }
    if (msg.tipo === "cvNoAdjuntado") {
      const texto = N.textoDescargaNoAdjuntada(msg.motivo);
      anota(`respaldo manual: ${texto}`);
      muestraToast(texto);
    }
    return false;
  });

  async function respaldoSiFallo(rc, externalId, texto, urlPerfil = null) {
    if (rc && (rc.result === "saved" || rc.result === "exists")) return;
    if (await armaRespaldo(externalId, urlPerfil)) {
      muestraToast(`${texto}\n${rc && rc.pista ? PISTA_CV : N.textoDeCv(rc)}\n\nAbre el perfil de este candidato y descarga el CV con el botón de Indeed (60 s): si compruebo que es suyo, lo adjunto solo. Si no, te aviso y queda en Descargas.`);
    }
  }

  /** Tras un fallo del CV automático: 60 s en los que la descarga que haga el dueño se adjunta sola a este candidato
   *  si el worker comprueba que es de su perfil (0.8.2). */
  async function armaRespaldo(externalId, urlPerfil) {
    const r = await pideAlServicio({ tipo: "armaManual", externalId, url: urlPerfil, ms: MANUAL_MS });
    return !!(r && r.ok);
  }

  // ---------------------------------------------------------------------------
  // Envío
  // ---------------------------------------------------------------------------
  function mandaAlServicio(item) {
    return new Promise((resolver) => {
      try {
        chrome.runtime.sendMessage({ tipo: "enviar", item }, (res) => {
          if (chrome.runtime.lastError) resolver({ ok: false, error: "La extensión se recargó: vuelve a abrir la página." });
          else resolver(res || { ok: false, error: "Sin respuesta de la extensión." });
        });
      } catch {
        resolver({ ok: false, error: "La extensión se recargó: vuelve a abrir la página." });
      }
    });
  }

  /**
   * Baja el CV del detalle abierto desde ESTA pestaña (con la sesión de Indeed del usuario) y lo manda al hub. Solo se
   * llama desde «Enviar». Nunca lanza: devuelve { result, error } para el panel. No pulsa nada en Indeed.
   */
  async function enviaCv(externalId, sourcing = false) {
    try {
      let { url, boton } = X.enlaceCv(document, sourcing);
      // Smart Sourcing: el CV que generó la propia página al usar el menú de descarga de Indeed (captura-pagina.js).
      if (!url && sourcing) url = capturaCv();
      // 0.7.1 (1 clic): la propia extensión pulsa la descarga de Indeed (CV o, si no hay, «Indeed profile»), el worker la
      // ve en chrome.downloads, la sube y borra el duplicado. Si la página no tiene ese menú: descarga reciente (0.7.0).
      if (!url && sourcing) {
        if (controlDescarga()) {
          muestraToast("Bajando el CV/perfil de Indeed…");
          const espera = pideAlServicio({ tipo: "cvDescarga", externalId, auto: true });
          await pausa(150); // que el worker ya esté esperando antes del clic
          const op = await pulsaDescargaIndeed().catch(() => null);
          if (!op) {
            pideAlServicio({ tipo: "cancelaEsperaAuto" });
            await espera;
            return { result: "not-found", error: `no encontré la opción de descarga en el menú de Indeed (${ultimoMenu})` };
          }
          const r = await espera;
          if (r && (r.result === "saved" || r.result === "exists")) return { ...r, via: r.via || "chrome.downloads" };
          // 0.7.3: Indeed pudo abrir el PDF en vez de descargarlo.
          const ru = await cvDeUrlPagina(externalId, clicEn);
          if (ru) return ru;
          return r || { result: "failed", error: "sin respuesta de la extensión" };
        }
        muestraToast("Buscando el CV en las descargas de Indeed…");
        const r = await pideAlServicio({ tipo: "cvDescarga", externalId });
        return r || { result: "failed", error: "sin respuesta de la extensión" };
      }
      if (!url) return { result: "not-found", error: boton ? "Indeed lo muestra como botón sin enlace" : null };
      let res;
      try {
        res = await fetch(url, { credentials: "include" });
      } catch {
        return { result: "failed", error: "Indeed no dejó bajar el archivo" };
      }
      if (!N.enlaceIndeed(res.url || url) && !N.blobDeIndeed(res.url || url)) return { result: "failed", error: "el enlace salió de indeed.com" };
      if (!res.ok) return { result: "failed", error: `Indeed respondió ${res.status}` };
      const largo = Number(res.headers.get("content-length") || "0");
      if (largo > N.MAX_CV_EXTENSION) return { result: "failed", error: "el CV pasa de 4 MB" };
      // Lectura con tope: no se junta más de lo permitido.
      const lector = res.body.getReader();
      const trozos = [];
      let total = 0;
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        total += value.byteLength;
        if (total > N.MAX_CV_EXTENSION) {
          lector.cancel().catch(() => {});
          return { result: "failed", error: "el CV pasa de 4 MB" };
        }
        trozos.push(value);
      }
      const bytes = new Uint8Array(total);
      let o = 0;
      for (const t of trozos) { bytes.set(t, o); o += t.byteLength; }
      const v = N.validaCvBytes(bytes);
      if (!v.ok) return { result: "failed", error: v.motivo };
      const r = await pideAlServicio({ tipo: "cv", externalId, base64: N.aBase64(bytes) });
      return r || { result: "failed", error: "sin respuesta de la extensión" };
    } catch {
      return { result: "failed", error: "error al leer el CV" };
    }
  }

  // ---------------------------------------------------------------------------
  // Captura del CV en Smart Sourcing: captura-pagina.js (mundo de la página) deja un blob: en <html data-rtg-cv> y avisa
  // con «rtg-indeed-cv». Aquí solo se acepta un blob: del mismo origen y del mismo resumeKey (N.capturaValida).
  // ---------------------------------------------------------------------------
  const PISTA_CV = "Pulsa Enviar: la extensión baja el CV (o el perfil) de Indeed sola";
  const capturaCv = () => N.capturaValida(document.documentElement.getAttribute("data-rtg-cv"), location.href);
  document.addEventListener("rtg-indeed-cv", () => setTimeout(() => { ultimaHuella = ""; revisa(); }, 0));

  // ---------------------------------------------------------------------------
  // Pestaña auxiliar (0.6.0): la abrió el worker tras «Enviar» en Messages para traer el CV del perfil. Solo se entra en
  // este modo si el worker lo confirma por el id de ESTA pestaña; el externalId lo pone el worker. No envía al candidato
  // (eso ya lo hizo Messages): solo busca el CV, lo manda y avisa. El worker cierra la pestaña y corta a los 25 s.
  // ---------------------------------------------------------------------------
  const TIEMPO_BUSQUEDA_MS = 20000; // 0.7.8: dos intentos (menú ≤3 s + descarga ≤5 s cada uno) + carga del perfil
  const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * 0.7.1: la flecha de descarga de Indeed en el perfil de Sourcing. Solo dentro de isp_action_bar /
   * sourcing-download-menu (nunca enlaces de mensajes).
   */
  const ZONA_DESCARGA = "[data-testid='isp_action_bar'], [data-testid='sourcing-download-menu']";
  let ultimoMenu = "sin menú";
  let ultimoElemento = null; // 0.7.3: atributos de la opción pulsada (diagnóstico)
  let clicEn = 0; // 0.7.3: cuándo se pulsó la opción (la URL capturada tiene que ser posterior)

  /**
   * 0.7.3: si Indeed ABRIÓ el archivo (window.open / enlace / <a download>) en vez de descargarlo, captura-pagina.js dejó
   * la URL en <html data-rtg-url>. Se baja desde ESTA pestaña con la sesión de Indeed, se valida y se sube. null = no hay.
   */
  async function cvDeUrlPagina(externalId, desde) {
    const cap = N.urlAbiertaValida(document.documentElement.getAttribute("data-rtg-url"), location.href, desde);
    if (!cap) return null;
    try {
      let bytes = cap.url.startsWith("data:") ? N.bytesDeDataUrl(cap.url) : null;
      if (!bytes) {
        const res = await fetch(cap.url, { credentials: "include" });
        if (!res.ok) return { result: "failed", error: `Indeed respondió ${res.status} (${cap.via})`, via: cap.via };
        const largo = Number(res.headers.get("content-length") || "0");
        if (largo > N.MAX_CV_EXTENSION) return { result: "failed", error: "el CV pasa de 4 MB", via: cap.via };
        bytes = new Uint8Array(await res.arrayBuffer());
      }
      const v = N.validaCvBytes(bytes);
      if (!v.ok) return { result: "failed", error: `${v.motivo} (${cap.via} → ${N.rutaSegura(cap.url)})`, via: cap.via };
      const r = await pideAlServicio({ tipo: "cv", externalId, base64: N.aBase64(bytes) });
      return { ...(r || { result: "failed", error: "sin respuesta de la extensión" }), via: cap.via };
    } catch {
      return { result: "failed", error: `no se pudo leer lo que abrió Indeed (${cap.via} → ${N.rutaSegura(cap.url)})`, via: cap.via };
    }
  }
  const lineaPagina = (desde) => {
    try {
      const d = JSON.parse(document.documentElement.getAttribute("data-rtg-url") || "null");
      if (!d || !(d.en >= desde)) return "la página no abrió ni enlazó nada";
      return `la página abrió ${N.rutaSegura(d.url)} por ${String(d.via).slice(0, 30)} (no válida para este perfil)`;
    } catch { return "?"; }
  };
  function controlDescarga() {
    for (const z of document.querySelectorAll(ZONA_DESCARGA)) {
      for (const b of [z, ...z.querySelectorAll("button, [role='button']")]) {
        if (!b.matches("button, [role='button']")) continue;
        const t = `${b.getAttribute("aria-label") || ""} ${b.innerText || b.textContent || ""} ${b.getAttribute("data-testid") || ""}`;
        if (/download|descarg/i.test(t)) return b;
      }
    }
    return null;
  }

  /**
   * Abre UNA vez el menú de descarga de Indeed y pulsa la opción: primero el CV, si no el «Indeed profile», si no «PDF»
   * (N.eligeOpcionDescarga). Devuelve el tipo elegido o null. Solo se llama desde «Enviar» (o la pestaña auxiliar).
   */
  /** 0.7.4: secuencia completa de puntero + clic (algunos menús escuchan pointerdown/mousedown, no click). */
  function clicCompleto(el) {
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    try {
      el.dispatchEvent(new PointerEvent("pointerdown", { ...o, pointerType: "mouse", isPrimary: true }));
      el.dispatchEvent(new MouseEvent("mousedown", o));
      el.dispatchEvent(new PointerEvent("pointerup", { ...o, pointerType: "mouse", isPrimary: true }));
      el.dispatchEvent(new MouseEvent("mouseup", o));
    } catch { /* nada */ }
    el.click();
  }

  async function pulsaDescargaIndeed(excluye = []) {
    const boton = controlDescarga();
    if (!boton) { ultimoMenu = "sin flecha de descarga"; return null; }
    // 0.7.7: si el menú ya está abierto, no se vuelve a pulsar la flecha (lo cerraría).
    if (opcionesMenu(boton).length === 0) boton.click();
    // 0.7.2: el menú puede tardar (más en una pestaña oculta, con timers frenados): se mira hasta ~4 s, sin volver a pulsar.
    let els = [];
    let op = null;
    let textos = [];
    // 0.7.8: mira cada 150 ms hasta 3 s (sale en cuanto aparece la opción).
    for (let intento = 0; intento < 20 && !op; intento++) {
      await pausa(150);
      els = opcionesMenu(boton);
      textos = els.map((el) => `${el.innerText || el.textContent || ""} ${el.getAttribute("aria-label") || ""}`.trim());
      op = N.eligeOpcionDescarga(textos.map((texto) => ({ texto, dentro: true })), excluye);
    }
    ultimoMenu = `opciones: ${textos.map((t) => t.replace(/\s+/g, " ").slice(0, 30)).join(" | ").slice(0, 200) || "ninguna"}`;
    if (!op) return null;
    // 0.7.4: la opción elegida puede ser el <li> que envuelve al control real (0.7.3 pulsó «li» y no pasó nada): se
    // pulsa el control interactivo de dentro, si lo hay.
    const el0 = els[op.indice];
    const el = el0.matches("button, a[href], [role='menuitem'], [role='option']") ? el0 : el0.querySelector("button, a[href], [role='menuitem'], [role='option'], [tabindex]") || el0;
    const ancla = el.matches("a") ? el : el.closest("a") || el.querySelector("a[href]");
    ultimoElemento = N.describeOpcion({
      tag: el.tagName, role: el.getAttribute("role"), testid: el.getAttribute("data-testid"),
      href: ancla && ancla.getAttribute("href"), base: location.href, download: ancla ? ancla.getAttribute("download") : null,
      target: ancla && ancla.getAttribute("target"), anclaDentro: !!ancla && ancla !== el,
    }) + (el !== el0 ? ` (dentro de <${el0.tagName.toLowerCase()}>)` : "");
    clicEn = Date.now();
    clicCompleto(el);
    return op.tipo;
  }

  // 0.7.7: solo dentro del menú real (<ul data-testid=sourcing-download-menu> o lo que apunta aria-controls); antes se
  // buscaba en todo isp_action_bar y se pulsaba un botón «resume» que no era del menú.
  function opcionesMenu(boton) {
    const zonas = [...document.querySelectorAll("[data-testid='sourcing-download-menu']")];
    const ctl = boton.getAttribute("aria-controls");
    const zc = ctl && document.getElementById(ctl);
    if (zc && !zonas.includes(zc)) zonas.push(zc);
    const els = [];
    for (const z of zonas) {
      for (const el of z.querySelectorAll("button, a[href], [role='menuitem'], [role='option']")) {
        if (el === boton || el.contains(boton) || el.closest("#rtg-indeed-host") || els.includes(el)) continue;
        if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
        if (!el.getClientRects().length) continue;
        if (els.some((o) => o.contains(el) || el.contains(o))) continue;
        els.push(el);
      }
    }
    return els;
  }

  async function modoAuxiliar() {
    const yo = await pideAlServicio({ tipo: "auxiliar?" });
    if (!yo || !yo.ok || !yo.perfil) return false;
    const fin = (resultado) => pideAlServicio({ tipo: "auxiliarFin", resultado });
    const sourcing = yo.perfil.tipo === "sourcing";
    const inicio = Date.now();
    let menuPulsado = false;
    const etapa = { version: yo.version, aterrizo: false, flecha: false, menu: "sin menú", opcion: null, intentos: 0, probadas: [] };
    const probadas = etapa.probadas;
    // 0.7.9: diagnóstico de lo que ve Chrome en la ventana auxiliar (¿visible? ¿corre requestAnimationFrame?).
    etapa.visibilidad = document.visibilityState;
    try { requestAnimationFrame(() => { etapa.raf = true; etapa.visibilidad = document.visibilityState; }); } catch { /* nada */ }
    async function intentaOpcion(excluye) {
      const op = await pulsaDescargaIndeed(excluye).catch(() => null);
      etapa.menu = ultimoMenu;
      etapa.elemento = ultimoElemento;
      if (op) { etapa.opcion = op; etapa.intentos++; if (!probadas.includes(op)) probadas.push(op); }
      else if (!etapa.intentos) etapa.intentos = 0;
      return op;
    }
    while (Date.now() - inicio < TIEMPO_BUSQUEDA_MS) {
      if (!N.aterrizoEnPerfil(yo.perfil, location.href)) {
        await pausa(250);
        continue;
      }
      etapa.aterrizo = true;
      const listo = sourcing ? !!capturaCv() : !!(document.querySelector(X.SELECTORES.perfilSolicitud) && X.enlaceCv(document, false).url);
      if (listo) {
        const rc = await enviaCv(yo.externalId, sourcing);
        fin({ result: rc.result, error: rc.pista ? "Indeed no generó el CV" : rc.error, perfil: rc.perfil === true, via: sourcing ? "blob de la página" : "enlace del CV" });
        return true;
      }
      // 0.7.3: Indeed abrió el PDF (window.open / enlace / <a download>) en vez de descargarlo.
      if (sourcing && menuPulsado) {
        const ru = await cvDeUrlPagina(yo.externalId, clicEn);
        if (ru && (ru.result === "saved" || ru.result === "exists")) {
          fin({ result: ru.result, error: null, perfil: etapa.opcion === "perfil", via: `${ru.via} · opción «${etapa.opcion}» (intento ${etapa.intentos}, ventana)`.slice(0, 40) });
          return true;
        }
        if (ru && !etapa.urlFallo) etapa.urlFallo = ru.error;
      }
      // 0.7.9: ahora en ventanita aparte sin foco. 0.7.8: sin pestaña visible nunca. Primer intento «perfil» (el menú suele traer solo «Download profile»); si a
      // los ~6 s no llegó nada, segundo intento con la opción que falta (cv/pdf). La pestaña sigue oculta, pero
      // oculta-pagina.js le hace creer a Indeed que está visible y con foco.
      if (sourcing && !menuPulsado && controlDescarga()) {
        menuPulsado = true;
        etapa.flecha = true;
        await intentaOpcion(["cv"]);
        if (!etapa.opcion) await intentaOpcion(probadas);
      } else if (sourcing && menuPulsado && etapa.intentos < 2 && N.tocaOtroIntento(clicEn, Date.now(), probadas)) {
        await intentaOpcion(probadas);
      }
      await pausa(250);
    }
    // 0.7.2: el motivo dice en qué etapa se quedó (antes: «el perfil no mostró el CV» para todo).
    if (sourcing) {
      etapa.pagina = etapa.urlFallo || (menuPulsado ? lineaPagina(clicEn) : null);
      fin({ result: etapa.aterrizo ? "not-found" : "failed", error: N.motivoAuxiliar(etapa) });
    }
    else fin({ result: N.aterrizoEnPerfil(yo.perfil, location.href) ? "not-found" : "failed", error: N.aterrizoEnPerfil(yo.perfil, location.href) ? "el perfil no mostró el CV" : "Indeed no abrió el perfil (¿sesión?)" });
    return true;
  }

  /**
   * 0.8.0: pide al worker ENCOLAR el perfil para traer el CV en segundo plano y responde al momento. El trabajo sigue
   * aunque esta pestaña cambie de candidato, navegue o se cierre; el resultado llega luego por «colaFin».
   */
  function cvDesdePerfil(perfil, externalId, nombre) {
    return Promise.race([
      pideAlServicio({ tipo: "perfilAuto", url: perfil.url, externalId, nombre }),
      pausa(8000).then(() => null),
    ]).then((r) => r || { result: "failed", error: "sin respuesta de la extensión" });
  }

  // 0.8.0: estado de la cola (chrome.storage.local «colaCv», la escribe el worker) en el panel.
  function pintaCola(cola) {
    if (!panel) return;
    const lista = Array.isArray(cola) ? cola : [];
    if (!lista.length) return panel.cola.classList.add("oculto");
    const r = N.colaResumen(lista);
    panel.cola.classList.remove("oculto");
    panel.colaT.textContent = `CV en segundo plano: ${r.pendientes + r.corriendo} en cola · ${r.listos} listos · ${r.fallos} fallaron`;
    panel.colaL.replaceChildren(...N.colaLineas(lista).map((l) => { const d = document.createElement("div"); d.textContent = l; return d; }));
  }

  /** Lee el detalle abierto y lo manda. Solo desde el botón «Enviar a RTG Hub». */
  async function envia() {
    if (enCurso) return;
    enCurso = true;
    muestraPerfil(null);
    if (panel) panel.enviar.disabled = true;
    try {
      const href = location.href;
      const item = await X.extraer(document, href);
      // Puesto: si el selector está visible, es obligatorio; si no era seguro, el dueño tiene que haberlo tocado o
      // pulsar Enviar una segunda vez (confirmación).
      if (!panel.puestoCaja.classList.contains("oculto")) {
        if (!panel.puesto.value) throw new Error("Elige el puesto en RTG Hub antes de enviar.");
        if (!puestoSeguro && !puestoTocado && !confirmadoPuesto) {
          confirmadoPuesto = true;
          throw new Error(`¿El puesto es «${panel.puesto.value}»? Cámbialo o pulsa Enviar otra vez para confirmar.`);
        }
        item.role = panel.puesto.value;
        if (tituloIndeed) {
          const { puestoPorTitulo = {} } = await leeStorage(["puestoPorTitulo"]);
          puestoPorTitulo[N.claveDeTitulo(tituloIndeed)] = panel.puesto.value;
          await escribeStorage({ puestoPorTitulo });
        }
      }
      // Lo que eligió el dueño en «Programar llamada».
      {
        if (panel.sinLlamada.checked) item.noCall = true;
        else if (panel.fecha.value && panel.hora.value) {
          const [y, mo, d] = panel.fecha.value.split("-").map(Number);
          const [h, mi] = panel.hora.value.split(":").map(Number);
          const cuando = N.instanteChicago(y, mo, d, h, mi);
          if (cuando.getTime() <= Date.now()) throw new Error("La hora de la llamada ya pasó: corrígela o marca «Sin llamada».");
          item.callAt = cuando.toISOString();
        }
      }
      const { enviados = {} } = await leeStorage(["enviados"]);
      // Messages con el perfil enlazado en la cabecera: mismo externalId que el perfil (src-/app-), salvo envíos viejos.
      const perfil = item.kind === "message" ? X.perfilDeConversacion(document) : null;
      if (perfil) item.externalId = N.externalIdUnificado(item.externalId, perfil, enviados);
      muestraToast(`Enviando ${item.candidateName}…`);
      const res = await mandaAlServicio(item);
      // Lo que el hub ya respondió (creado, ya estaba, omitido o error del propio hub) se anota:
      if (res.ok) { ultimoExternalId = item.externalId; ultimaUrlPerfil = perfil ? perfil.url : null; }
      if (res.ok) await escribeStorage({ enviados: N.anotaEnviado(enviados, item.externalId, res.resultado && res.resultado.result) });
      const texto = N.textoDeResultado(res, item.candidateName);
      muestraPerfil(res.ok ? N.enlacePerfil(res.resultado) : null);
      // El CV va aparte y DESPUÉS: si falla, el envío del candidato ya quedó igual que antes.
      if (res.ok && res.resultado && res.resultado.result !== "failed") {
        // 0.7.8: el candidato ya quedó en RTG Hub; el CV se trae en segundo plano y el botón se libera ya.
        (async () => {
        if (perfil) {
          const rc = await cvDesdePerfil(perfil, item.externalId, item.candidateName);
          if (rc.result === "queued") {
            const extra = rc.estado === "ya-listo" ? "el CV ya estaba guardado" : rc.estado === "ya-en-cola" ? "el CV ya estaba en cola" : `CV en cola (${rc.enCola}); puedes pasar al siguiente candidato`;
            muestraToast(`${texto}\n${extra}`);
          } else {
            muestraToast(`${texto}\n${N.textoDeCv(rc)}`);
          }
        } else {
          muestraToast(`${texto}\n${item.kind === "sourcing" ? "Bajando el CV/perfil de Indeed…" : "Buscando CV…"}`);
          const rc = await enviaCv(item.externalId, item.kind === "sourcing");
          muestraToast(`${texto}\n${rc.pista ? PISTA_CV : N.textoDeCv(rc)}`);
          await respaldoSiFallo(rc, item.externalId, texto);
        }
        })().catch(() => muestraToast(`${texto}\nNo se pudo traer el CV.`));
      } else muestraToast(texto);
    } catch (e) {
      muestraToast(e.message || "No se pudo leer la página.");
    } finally {
      enCurso = false;
      if (panel) panel.enviar.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Cambios de página (sin pedir nada: solo mirar la URL que ya cambió)
  // ---------------------------------------------------------------------------
  async function alCambiarPagina() {
    const href = location.href;
    const tipo = X.tipoDePagina(href, document);
    // El panel sale en TODA página de Indeed: así «Copiar diagnóstico» siempre está a mano aunque la forma de la URL
    // todavía no sea la que esperamos. Enviar solo funciona en una página que sí reconocemos como detalle.
    montaPanel();
    panel.host.style.display = "";
    muestraToast(tipo && tipo.detalle ? "" : "Abre un mensaje o una solicitud. Si ya está abierto, usa «Copiar diagnóstico».");
    preparaLlamada(!!(tipo && tipo.detalle), !!(tipo && tipo.kind === "sourcing"));
    confirmadoPuesto = false;
    preparaPuesto(!!(tipo && tipo.detalle));
    if (!tipo || !tipo.detalle) return;
    if (!enCurso && tipo.kind === "sourcing") {
      muestraToast(`Perfil de Sourcing: ${X.nombreSourcing(document) || "?"}\n${capturaCv() ? "CV listo (lo generó Indeed): pulsa Enviar" : PISTA_CV}`);
      return;
    }
    if (!enCurso) {
      const enc = X.encabezadoAbierto(document);
      if (enc && enc.nombre) muestraToast(`Conversación abierta: ${enc.nombre}${enc.puesto ? ` · ${enc.puesto}` : ""}`);
    }
  }

  // La bandeja de Indeed es una SPA: al cambiar de conversación a veces cambia la URL y a veces solo el DOM. La
  // «huella» junta las dos cosas (URL + nombre y puesto del encabezado abierto); si cambia, se vuelve a revisar.
  function huella() {
    const enc = X.encabezadoAbierto(document);
    return `${location.href}|${enc ? `${enc.nombre}|${enc.puesto}` : ""}|${X.nombreSourcing(document) || ""}`;
  }

  let ultimaHuella = "";
  let espera = null;
  function revisa() {
    const h = huella();
    if (h === ultimaHuella) return;
    ultimaHuella = h;
    alCambiarPagina();
  }
  const programa = () => {
    clearTimeout(espera);
    espera = setTimeout(revisa, 400);
  };
  new MutationObserver((cambios) => {
    // Ignora los cambios del propio panel.
    if (cambios.every((c) => panel && panel.host.contains(c.target))) return;
    programa();
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener("popstate", programa);
  window.addEventListener("hashchange", programa);
  setInterval(revisa, 1500);
  revisa();
  // 0.7.0: el worker pide a ESTA pestaña leer una descarga de Indeed (blob: de este mismo origen, o https *.indeed.com
  // con la sesión). Solo del worker de esta extensión; devuelve los bytes en base64 solo si son PDF/DOC/DOCX.
  chrome.runtime.onMessage.addListener((msg, sender, responder) => {
    if (!msg || msg.tipo !== "bajaUrl" || sender.id !== chrome.runtime.id || sender.tab) return false;
    (async () => {
      const u = String(msg.url || "");
      let ok = false;
      try {
        ok = u.startsWith("blob:") ? new URL(u.slice(5)).origin === location.origin && N.blobDeIndeed(u) : !!N.enlaceIndeed(u);
      } catch { ok = false; }
      if (!ok) return { error: "URL no permitida" };
      let res;
      try {
        res = await fetch(u, { credentials: "include" });
      } catch {
        return { error: "fetch falló (¿blob revocado o CORS?)" };
      }
      if (!res.ok) return { error: `respondió ${res.status}` };
      const b = new Uint8Array(await res.arrayBuffer());
      const v = N.validaCvBytes(b);
      return v.ok ? { base64: N.aBase64(b) } : { error: v.motivo };
    })().then(responder, () => responder({ error: "error al leer" }));
    return true;
  });
  // 0.8.0: la cola del CV en segundo plano. El aviso «colaFin» llega solo si esta pestaña sigue abierta.
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || msg.tipo !== "colaFin" || sender.id !== chrome.runtime.id || sender.tab) return false;
    const r = msg.resultado || {};
    if (msg.externalId === ultimoExternalId) {
      const texto = `${msg.nombre || "Candidato"}: ${N.textoDeCv(r)}`;
      muestraToast(texto);
      respaldoSiFallo(r, msg.externalId, msg.nombre || "", msg.url).catch(() => {});
    }
    return false;
  });
  try {
    chrome.storage.onChanged.addListener((cambios, area) => {
      if (area === "local" && cambios.colaCv) pintaCola(cambios.colaCv.newValue);
    });
    chrome.storage.local.get("colaCv").then(({ colaCv }) => { montaPanel(); pintaCola(colaCv); }, () => {});
  } catch { /* extensión recargada */ }
  if (panel) panel.colaLimpia.addEventListener("click", () => pideAlServicio({ tipo: "colaLimpia" }));
  // ¿Soy la pestaña auxiliar del perfil? (solo si el worker lo confirma por el id de esta pestaña)
  modoAuxiliar().catch(() => {});
})();

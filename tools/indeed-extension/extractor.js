/*
 * Lee la página de Indeed que el dueño tiene abierta. ÚNICO sitio que sabe cómo es el DOM de Indeed.
 *
 * SOLO LECTURA: no pulsa nada, no navega, no escribe en la página (la única excepción, el menú de descarga en la
 * pestaña auxiliar de Sourcing, vive en content.js). Los selectores marcados TODO son suposiciones sin
 * probar contra Indeed real; el botón «Copiar diagnóstico» saca un esquema sin texto personal para corregirlos.
 *
 * Depende de nucleo.js (cargado antes). Expone `globalThis.RTGExtractor`.
 */
(function () {
  const N = globalThis.RTGNucleo;

  const SELECTORES = {
    paginas: {
      // TODO: forma real de la URL de la bandeja y de cada conversación/solicitud.
      mensajes: /\/messages?(\/|$|\?)/i,
      solicitudes: /\/applications?(\/|$|\?)/i,
    },
    // Bandeja de mensajes actual (confirmado con «Copiar diagnóstico» del dueño, dic 2026).
    hilo: "[data-testid='indeed-messaging--Conversation']",
    cabeceraHilo: "[data-testid='indeed-messaging--Conversation__header']",
    eventosHilo: "[data-testid='indeed-messaging--ConversationEvents__container']",
    // Perfil de solicitud (PR #1209): ahí no se busca Smart Sourcing.
    perfilSolicitud: "[data-testid='candidate-review-page']",
    // TODO: el contenedor principal del detalle (si falla, se usa todo el documento).
    contenedor: ["main", "[role='main']"],
    // TODO: encabezado con el nombre del candidato.
    encabezados: "h1, h2, [role='heading']",
    // TODO: burbujas de los mensajes de la conversación.
    burbujas: "[data-testid*='message'], [class*='message-bubble'], [class*='MessageBubble']",
    // TODO: cómo se marca una burbuja que escribió el empleador (para no mandar sus propios mensajes).
    esDelEmpleador: /outgoing|sent|employer|self|own/i,
    // TODO: chips de calificaciones de la solicitud.
    calificaciones: "[data-testid*='qualification'], [class*='qualification'], [class*='chip']",
    // TODO: la conversación seleccionada en la lista lateral (para el nombre si no hay encabezado).
    conversacionActiva: "[aria-selected='true']",
    // Textos de los enlaces de acción (se comparan en minúsculas).
    enlaceSolicitud: /see full application|ver (la )?solicitud/i,
    enlaceCv: /view resume|ver (el )?curr[ií]culum/i,
    // Cuántos mensajes del candidato se mandan (los más recientes).
    mensajesMaximos: 3,
  };

  /** Con encabezado abierto: el panel del hilo (sube desde el encabezado hasta antes de abarcar la lista lateral). */
  const panelDelHilo = (enc) => {
    let nodo = enc.el;
    while (nodo.parentElement && nodo.parentElement !== nodo.ownerDocument.body) {
      const p = nodo.parentElement;
      if (p.querySelector("[aria-selected='true'], [role='listbox'], [role='list'], nav, aside")) {
        const lista = p.querySelector("[aria-selected='true'], [role='listbox'], [role='list'], nav, aside");
        if (!lista.contains(enc.el)) return nodo;
      }
      nodo = p;
    }
    return nodo;
  };

  const contenedorDe = (doc) => {
    const hilo = doc.querySelector(SELECTORES.hilo);
    if (hilo) return hilo;
    const enc = encabezadoAbierto(doc);
    if (enc && enc.nombre) return panelDelHilo(enc);
    for (const s of SELECTORES.contenedor) {
      const el = doc.querySelector(s);
      if (el) return el;
    }
    return doc.body;
  };

  const RE_APLICADO = /^\s*(applied (to|for)|se postul[oó] (a|para)|postulado a)\s/i;
  // Listas laterales de la bandeja: ahí también puede salir «Applied to…» de OTRAS conversaciones.
  const NO_NOMBRE = /^(view|see|send|message|messages|reply|schedule|set up|more|show|hide|ver|enviar|mensaje|responder|copiar|applied|interview)\b/i;
  const EN_LISTA = "[role='listbox'], [role='list'], [role='option'], [role='listitem'], li, nav, aside";

  /**
   * La conversación abierta según el DOM (la bandeja nueva de Indeed no siempre cambia la URL): el elemento más
   * pequeño cuyo texto empieza con «Applied to … in …», fuera de la lista lateral, y el nombre del candidato que está
   * en el mismo encabezado. null si no hay conversación abierta.
   */
  function encabezadoAbierto(doc) {
    // Bandeja actual de Indeed (diagnóstico real del dueño): data-testid estables.
    const cab = doc.querySelector(SELECTORES.cabeceraHilo);
    if (cab) {
      const textoCab = (cab.innerText || cab.textContent || "").trim();
      const vac = N.vacanteAplicada(textoCab);
      let nombre = null;
      for (const sel of ["h1, h2, h3, h4, [role='heading']", "span, div, a, p, strong, b"]) {
        for (const c of cab.querySelectorAll(sel)) {
          const t = (c.innerText || c.textContent || "").trim();
          if (t && t.length <= 60 && !t.includes("\n") && N.pareceNombre(t) && !NO_NOMBRE.test(t)) { nombre = t; break; }
        }
        if (nombre) break;
      }
      if (!nombre) {
        const primera = textoCab.split("\n")[0].trim();
        if (N.pareceNombre(primera)) nombre = primera;
      }
      // Sin «Applied to …» en la cabecera: el puesto sale del mensaje automático de la empresa en la conversación
      // («thanks for applying to our <puesto> job»). Solo sugiere el selector; el usuario lo ve antes de enviar.
      let puesto = vac && vac.puesto;
      if (!puesto) {
        const ev = doc.querySelector(SELECTORES.eventosHilo);
        puesto = ev ? N.puestoDeMensajeDeEmpresa((ev.innerText || ev.textContent || "").slice(0, 20000)) : null;
      }
      return { el: cab, nombre, puesto, ubicacion: vac && vac.ubicacion, testid: true };
    }
    // Recorre solo los nodos de texto (barato): el que empieza con «Applied to» marca el encabezado; su elemento es
    // el padre (o el abuelo si el puesto viene en otra etiqueta).
    const hojas = [];
    const w = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */);
    for (let n = w.nextNode(); n && hojas.length < 50; n = w.nextNode()) {
      if (!RE_APLICADO.test(`${n.nodeValue} `)) continue;
      let el = n.parentElement;
      if (!el || el.closest("script, style, noscript, #rtg-indeed-host")) continue;
      for (let i = 0; i < 2 && !N.vacanteAplicada(el.textContent.trim()) && el.parentElement; i++) el = el.parentElement;
      if (el.textContent.trim().length <= 200) hojas.push(el);
    }
    if (!hojas.length) return null;
    const fuera = hojas.filter((el) => !el.closest(EN_LISTA));
    const el = fuera[0] || hojas.find((h) => h.closest("[aria-selected='true']"));
    if (!el) return null;
    const vacante = N.vacanteAplicada((el.innerText || el.textContent || "").trim());
    // El nombre: sube hasta 5 niveles y busca un texto corto con forma de nombre (el encabezado del hilo).
    let nombre = null;
    let nodo = el;
    for (let i = 0; i < 5 && nodo && !nombre; i++) {
      nodo = nodo.parentElement;
      if (!nodo) break;
      for (const sel of ["h1, h2, h3, h4, [role='heading']", "span, div, a, p, strong, b"]) {
        for (const c of nodo.querySelectorAll(sel)) {
          if (c.contains(el) || el.contains(c) || c.closest(EN_LISTA)) continue;
          const t = (c.innerText || c.textContent || "").trim();
          if (t && t.length <= 60 && !t.includes("\n") && N.pareceNombre(t) && !NO_NOMBRE.test(t)) {
            nombre = t;
            break;
          }
        }
        if (nombre) break;
      }
    }
    return { el, nombre, puesto: vacante && vacante.puesto, ubicacion: vacante && vacante.ubicacion };
  }

  /**
   * Tipo de página y si es un detalle. Primero la URL (ruta con id, ?id=, #/conversations/id); si la URL no basta,
   * el DOM: una conversación abierta con su encabezado «Applied to … in …».
   */
  function tipoDePagina(href, doc) {
    const kindUrl = N.tipoDeUrl(href);
    // Perfil de Smart Sourcing (candidatos invitados). Va antes que la URL de solicitud porque su ruta puede llevar
    // /candidates/<id>; nunca en la bandeja (cabecera de conversación) ni en el perfil de solicitud.
    if (doc && kindUrl !== "message" && !doc.querySelector(SELECTORES.cabeceraHilo) && !doc.querySelector(SELECTORES.perfilSolicitud)) {
      const ss = kindUrl === "sourcing" || esSmartSourcing(doc);
      if (ss && nombreSourcing(doc)) return { kind: "sourcing", detalle: true, por: kindUrl === "sourcing" ? "url" : "dom" };
      if (kindUrl === "sourcing") return { kind: "sourcing", detalle: false };
    }
    if (kindUrl && N.idDeUrl(href) !== null) return { kind: kindUrl, detalle: true, por: "url" };
    const enc = doc ? encabezadoAbierto(doc) : null;
    if (enc && enc.nombre) return { kind: kindUrl || "message", detalle: true, por: "dom" };
    if (!kindUrl) return null;
    return { kind: kindUrl, detalle: false };
  }

  /**
   * ¿Es una página de Smart Sourcing? Por el título de la pestaña, un encabezado/barra con «Smart Sourcing», o la barra
   * «Find candidates … Saved searches». Suposición (dic 2026): sin diagnóstico real todavía.
   */
  function esSmartSourcing(doc) {
    if (/smart sourcing/i.test(doc.title || "")) return true;
    for (const el of doc.querySelectorAll("header, nav, [role='banner'], [role='navigation'], h1, h2, h3")) {
      if (el.closest("#rtg-indeed-host")) continue;
      const t = (el.textContent || "").slice(0, 2000);
      if (/smart sourcing/i.test(t)) return true;
      if (/find candidates/i.test(t) && /saved searches/i.test(t)) return true;
    }
    return false;
  }

  /** El h1 con forma de nombre del perfil de Sourcing, o null. */
  function h1Sourcing(doc) {
    for (const h of doc.querySelectorAll("h1")) {
      if (h.closest("#rtg-indeed-host")) continue;
      const t = (h.innerText || h.textContent || "").trim();
      if (t && !t.includes("\n") && N.pareceNombre(t) && !TITULOS_DE_INDEED.test(t) && !NO_NOMBRE.test(t)) return { el: h, nombre: t };
    }
    return null;
  }
  const nombreSourcing = (doc) => (h1Sourcing(doc) || {}).nombre || null;

  /** Ciudad del perfil: una línea «Ciudad, TX» cerca del h1 (hasta 3 niveles arriba). No inventa: null si no hay. */
  function ubicacionSourcing(h) {
    let nodo = h.el;
    for (let i = 0; i < 3 && nodo.parentElement; i++) {
      nodo = nodo.parentElement;
      const lineas = (nodo.innerText || nodo.textContent || "").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 12);
      const l = lineas.find((x) => /^[\p{L} .'-]{2,40},\s*[A-Z]{2}(?:\s+\d{5})?$/u.test(x));
      if (l) return l;
    }
    return null;
  }

  // Títulos de Indeed que tienen forma de nombre (2–4 palabras) y no lo son. Llegaron al hub como «candidatos».
  const TITULOS_DE_INDEED = /^(activity feed|manage candidates|manage jobs|all candidates|candidate details|job details|messages|inbox|new message|interview(s)? scheduled|find candidates|post a job|my jobs|view resume|see full application|employer dashboard)$/i;

  function nombreDelDetalle(doc, contenedor) {
    const n = nombreCrudo(doc, contenedor);
    return n && !TITULOS_DE_INDEED.test(n.trim()) && !NO_NOMBRE.test(n.trim()) ? n : null;
  }

  function nombreCrudo(doc, contenedor) {
    const enc = encabezadoAbierto(doc);
    if (enc && enc.nombre) return enc.nombre;
    for (const h of contenedor.querySelectorAll(SELECTORES.encabezados)) {
      const t = (h.innerText || "").trim();
      if (N.pareceNombre(t)) return t;
    }
    const activa = doc.querySelector(SELECTORES.conversacionActiva);
    const primera = activa ? (activa.innerText || "").trim().split("\n")[0].trim() : "";
    return N.pareceNombre(primera) ? primera : null;
  }

  function mensajesDelCandidato(contenedor) {
    const eventos = contenedor.querySelector(SELECTORES.eventosHilo);
    const todas = [...contenedor.querySelectorAll(SELECTORES.burbujas)];
    if (!todas.length && eventos) return (eventos.innerText || eventos.textContent || "").trim().slice(-4000);
    const delCandidato = todas.filter((el) => {
      const marca = `${el.className || ""} ${el.getAttribute("data-testid") || ""}`;
      return !SELECTORES.esDelEmpleador.test(marca);
    });
    const textos = delCandidato.map((el) => (el.innerText || "").trim()).filter(Boolean);
    return textos.slice(-SELECTORES.mensajesMaximos).join("\n\n");
  }

  function primerTiempo(contenedor) {
    const t = contenedor.querySelector("time[datetime]");
    const iso = t ? new Date(t.getAttribute("datetime")) : null;
    return iso && !Number.isNaN(iso.getTime()) ? iso.toISOString() : null;
  }

  function enlaceQue(contenedor, patron) {
    for (const a of contenedor.querySelectorAll("a[href]")) {
      if (!patron.test((a.innerText || "").trim())) continue;
      const seguro = N.enlaceIndeed(a.href);
      if (seguro) return seguro;
    }
    return null;
  }

  /**
   * Del detalle abierto, el objeto con la forma exacta que acepta `POST /api/indeed-bot/ingest`.
   * Lanza un Error con el motivo si no hay nombre (no se manda nada sin nombre).
   */
  async function extraer(doc, href) {
    const tipo = tipoDePagina(href, doc);
    if (!tipo || !tipo.detalle) throw new Error("Esta página no es el detalle de una conversación o solicitud.");
    const contenedor = contenedorDe(doc);
    if (tipo.kind === "sourcing") {
      const h = h1Sourcing(doc);
      if (!h) throw new Error("No encontré el nombre del candidato en esta página.");
      const ubicacion = ubicacionSourcing(h);
      const tel = doc.querySelector("main a[href^='tel:'], [role='main'] a[href^='tel:']");
      return {
        kind: "sourcing",
        // Id de la URL (src-<id>); si no trae, hash de nombre + ciudad (nunca el nombre en claro).
        externalId: await N.externalIdDe({ kind: "sourcing", url: href, nombre: h.nombre, puesto: "", primerTiempo: ubicacion || "" }),
        receivedAt: new Date().toISOString(),
        candidateName: h.nombre,
        position: null,
        location: ubicacion,
        phone: tel ? N.telefonoDeTexto(tel.getAttribute("href").replace(/^tel:/, "")) : null,
        qualifications: [],
        links: { application: N.enlaceIndeed(href), resume: null },
      };
    }
    const texto = (contenedor.innerText || "").slice(0, 200_000);
    const nombre = nombreDelDetalle(doc, contenedor);
    if (!nombre) throw new Error("No encontré el nombre del candidato en esta página.");
    const enc = encabezadoAbierto(doc);
    const deTexto = N.vacanteAplicada(texto) || N.datosDeVacante(texto);
    const puesto = (enc && enc.puesto) || deTexto.puesto;
    const ubicacion = (enc && enc.ubicacion) || deTexto.ubicacion;
    const tiempo = primerTiempo(contenedor);
    const receivedAt = tiempo || new Date().toISOString();
    // Sin fecha en la página, el hash usa nombre + puesto + ciudad (no «ahora»): así Auto no repite la misma conversación.
    const externalId = await N.externalIdDe({ kind: tipo.kind, url: href, nombre, puesto, primerTiempo: tiempo || ubicacion });

    const tel = contenedor.querySelector("a[href^='tel:']");
    const phone = (tel && N.telefonoDeTexto(tel.getAttribute("href").replace(/^tel:/, ""))) || N.telefonoDeTexto(mensajesDelCandidato(contenedor)) || N.telefonoDeTexto(texto);

    if (tipo.kind === "message") {
      return {
        kind: "message",
        externalId,
        receivedAt,
        candidateName: nombre,
        position: puesto,
        location: ubicacion,
        text: mensajesDelCandidato(contenedor) || texto,
        phone,
      };
    }

    const chips = [...contenedor.querySelectorAll(SELECTORES.calificaciones)]
      .map((el) => (el.innerText || "").trim())
      .filter((t) => t && t.length <= 60);
    const qualifications = [...new Set(chips.length ? chips : N.calificacionesDeTexto(texto))];
    return {
      kind: "application",
      externalId,
      receivedAt,
      candidateName: nombre,
      position: puesto,
      location: ubicacion,
      phone,
      qualifications,
      links: {
        application: enlaceQue(contenedor, SELECTORES.enlaceSolicitud),
        resume: enlaceQue(contenedor, SELECTORES.enlaceCv),
      },
    };
  }

  /**
   * Esquema de la página SIN texto personal: etiquetas, clases, roles y atributos data-testid, con la cantidad de
   * caracteres de cada texto en lugar del texto. Los enlaces solo muestran el host y la forma de la ruta (ids en `:id`).
   */
  function diagnostico(doc, limite = 500) {
    const lineas = [];
    const sangria = (d) => "  ".repeat(d);
    const forma = (el) => {
      const tag = el.tagName.toLowerCase();
      const clases = [...(el.classList || [])].slice(0, 3).map((c) => `.${c.replace(/[^A-Za-z0-9_-]/g, "")}`).join("");
      const role = el.getAttribute("role") ? ` role=${el.getAttribute("role")}` : "";
      const testid = el.getAttribute("data-testid") ? ` data-testid=${el.getAttribute("data-testid")}` : "";
      let extra = "";
      if (tag === "a" && el.getAttribute("href")) {
        try {
          extra = ` href=${N.rutaSegura(el.href)}`;
        } catch {
          extra = " href=?";
        }
      }
      return `${tag}${clases}${role}${testid}${extra}`;
    };
    const recorre = (el, d) => {
      if (lineas.length >= limite || d > 14) return;
      if (["script", "style", "noscript", "svg", "path"].includes(el.tagName.toLowerCase())) return;
      const propio = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ").length;
      lineas.push(`${sangria(d)}<${forma(el)}>${propio ? ` [texto:${propio}]` : ""}`);
      for (const hijo of el.children) recorre(hijo, d + 1);
    };
    recorre(doc.body, 0);
    // Controles con palabras resume/cv/download en todo el documento (solo esas palabras y largos: nada personal).
    const tipo = tipoDePagina(doc.location.href, doc);
    const sourcing = !!(tipo && tipo.kind === "sourcing");
    const pistas = descriptoresCv(doc).map((d) => N.pistaDiagnostico(d, sourcing)).filter(Boolean).slice(0, 60);
    const loc = new URL(doc.location.href);
    // Oculta ids (segmentos con dígitos o de 16+ caracteres); deja palabras de ruta como «sourcing» o «candidates».
    // PRIVACIDAD: nunca valores de parámetros, hash ni «;params» (token, _gl, oref de doubleclick con la URL del CV).
    const oculta = N.ocultaRuta;
    const marcos = [...doc.querySelectorAll("iframe[src]")].slice(0, 10).map((f) => `  iframe ${N.rutaSegura(f.src)}`);
    return [
      `Diagnóstico RTG Indeed · ${new Date().toISOString()}`,
      `URL: ${loc.host}${oculta(loc.pathname)}`,
      `Captura de CV (Sourcing): ${N.capturaValida(doc.documentElement.getAttribute("data-rtg-cv"), doc.location.href) ? "sí" : "no"}`,
      `Host: ${loc.hostname} · ruta: ${oculta(loc.pathname)} · parámetros: ${N.clavesDeParametros(loc.search)} · hash: ${N.clavesDeParametros(loc.hash)}`,
      `Tipo detectado: ${tipo ? `${tipo.kind}${tipo.detalle ? " (detalle)" : ""}` : "ninguno"} · Smart Sourcing: ${esSmartSourcing(doc) ? "sí" : "no"} · h1 con nombre: ${h1Sourcing(doc) ? "sí" : "no"}`,
      `Perfil enlazado en la cabecera (Messages): ${(() => { const p = perfilDeConversacion(doc); return p ? `${p.tipo} ${N.rutaSegura(p.url)}` : "no"; })()}`,
      `Iframes (${marcos.length}):`,
      ...marcos,
      `Sin texto personal: solo etiquetas, clases, roles y largos de texto.`,
      ...lineas,
      "",
      `Controles de CV/descarga (${pistas.length}):`,
      ...(pistas.length ? pistas : ["(ninguno)"]),
    ].join("\n");
  }

  /**
   * Controles que pueden ser el CV: enlaces, botones y cualquier cosa con aria-label, primero en el detalle abierto
   * (cabecera y eventos de la conversación, o el contenedor del detalle) y después en todo el documento.
   */
  function descriptoresCv(doc) {
    // Solo controles de Indeed: cabecera de la conversación y panel del detalle (nunca `doc.body` entero). Lo que esté en
    // una burbuja de mensaje o en los eventos de la conversación (texto del candidato) se marca `enMensaje` y nunca se
    // baja. El resto de la página se recorre solo para el diagnóstico (zona «pagina», siempre descartado).
    const cab = doc.querySelector(SELECTORES.cabeceraHilo);
    const cont = contenedorDe(doc);
    const zonas = [[cab, "cabecera"], [cont !== doc.body ? cont : null, "detalle"], [doc.body, "pagina"]].filter((z) => z[0]);
    const vistos = new Set();
    const out = [];
    for (const [z, zona] of zonas) {
      for (const el of z.querySelectorAll("a[href], button, [role='button'], [role='link'], [aria-label], [title], [data-testid*='download' i]")) {
        if (vistos.has(el) || el.closest("#rtg-indeed-host")) continue;
        vistos.add(el);
        const enMensaje = !!(el.closest(SELECTORES.burbujas) || (el.tagName.toLowerCase() === "a" && el.closest(SELECTORES.eventosHilo)));
        out.push({
          zona,
          enMensaje,
          tag: el.tagName.toLowerCase(),
          texto: (el.innerText || el.textContent || "").trim().slice(0, 200),
          aria: el.getAttribute("aria-label") || el.getAttribute("title") || "",
          href: el.tagName.toLowerCase() === "a" ? el.href || el.getAttribute("href") || "" : el.getAttribute("data-href") || "",
          testid: el.getAttribute("data-testid") || "",
          role: el.getAttribute("role") || "",
        });
      }
    }
    return out;
  }

  /** { url } del CV del detalle abierto, o { url: null, boton } si solo hay un botón sin enlace (no se pulsa). */
  function enlaceCv(doc, sourcing = false) {
    const descs = descriptoresCv(doc);
    return { url: N.eligeEnlaceCv(descs, sourcing), boton: N.hayBotonCv(descs, sourcing) };
  }

  /**
   * Perfil del candidato que enlaza Indeed en la CABECERA de la conversación abierta (0.6.0), o null. Solo
   * resumes.indeed.com/resume/<key> (Sourcing) o un perfil de solicitud de employers.indeed.com (N.eligePerfil).
   */
  function perfilDeConversacion(doc) {
    if (!doc.querySelector(SELECTORES.cabeceraHilo)) return null;
    return N.eligePerfil(descriptoresCv(doc));
  }

  /** Texto de la conversación abierta para buscar la hora que pide el candidato (sus mensajes si se distinguen). */
  function textoParaLlamada(doc) {
    const c = contenedorDe(doc);
    return mensajesDelCandidato(c) || (c.innerText || c.textContent || "").slice(-4000);
  }

  globalThis.RTGExtractor = { perfilDeConversacion, esSmartSourcing, nombreSourcing, descriptoresCv, enlaceCv, SELECTORES, tipoDePagina, encabezadoAbierto, extraer, diagnostico, textoParaLlamada };
})();

/*
 * Funciones puras de la extensión (sin DOM, sin red, sin chrome.*). Las usan el content script, el service worker y
 * las pruebas (`node --test tools/indeed-extension/`). Se cargan como script clásico: exponen `globalThis.RTGNucleo`
 * y, si hay `module`, también `module.exports` para las pruebas.
 */
(function () {
  const RE_ID = /^[A-Za-z0-9_-]{6,120}$/;
  const RE_NOMBRE = /^\p{L}[\p{L}'.-]*(\s+\p{L}[\p{L}'.-]*){1,3}$/u;
  const SEGMENTOS_NO_ID = new Set([
    "messages", "message", "conversations", "conversation", "applications", "application",
    "candidates", "candidate", "employers", "inbox", "jobs", "app",
    "sourcing", "smartsourcing", "smart-sourcing", "resumes", "resume", "search", "profile", "profiles", "projects", "preview",
  ]);

  /** SHA-256 en hex, recortado a 32 caracteres. Sirve de identificador estable cuando la URL no trae ninguno. */
  async function hashCorto(texto) {
    const bytes = new TextEncoder().encode(texto);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  }

  /** El id de la conversación o solicitud en la URL (parámetro o último segmento), o null. */
  function idDeUrl(href) {
    let u;
    try {
      u = new URL(href);
    } catch {
      return null;
    }
    // Indeed también pone el id en el hash de la bandeja (#/conversations/<id> o #id=<id>).
    const hash = (u.hash || "").replace(/^#\/?/, "");
    const [hashRuta, hashQuery] = hash.split("?");
    const params = [u.searchParams, new URLSearchParams(hashQuery || (hashRuta.includes("=") ? hashRuta : ""))];
    for (const k of ["conversationId", "threadId", "applicationId", "applicantId", "candidateId", "resumeId", "resumeKey", "accountKey", "id"]) {
      for (const p of params) {
        const v = p.get(k);
        if (v && RE_ID.test(v)) return v;
      }
    }
    const segs = [...u.pathname.split("/"), ...(hashRuta.includes("=") ? [] : hashRuta.split("/"))].filter(Boolean);
    for (let i = segs.length - 1; i >= 0; i--) {
      if (RE_ID.test(segs[i]) && !SEGMENTOS_NO_ID.has(segs[i].toLowerCase())) return segs[i];
    }
    return null;
  }

  /**
   * externalId estable (sourcing: `src-<id>`): `msg-<id>` o `app-<id>` si la URL trae el id; si no, `msg-h<hash>` / `app-h<hash>` del nombre,
   * el puesto y la primera fecha del mensaje. Mismo contenido, mismo id: así el reenvío no duplica.
   */
  async function externalIdDe({ kind, url, nombre, puesto, primerTiempo }) {
    const pref = kind === "application" ? "app" : kind === "sourcing" ? "src" : "msg";
    // Sourcing: el resumeKey de /resume/<key> (nunca el token ni otros parámetros de la URL).
    const id = (kind === "sourcing" && resumeKeyDeUrl(url)) || idDeUrl(url);
    if (id) return `${pref}-${id}`;
    return `${pref}-h${await hashCorto([nombre ?? "", puesto ?? "", primerTiempo ?? ""].join("|"))}`;
  }

  /**
   * resumeKey del perfil de Smart Sourcing: https://resumes.indeed.com/resume/<key> (o /resumes/<key>) en *.indeed.com.
   * Solo el segmento de la ruta: los parámetros (token, from, _gl…) y el hash nunca cuentan. null si no hay.
   */
  function resumeKeyDeUrl(href) {
    try {
      const u = new URL(href);
      const h = u.hostname.toLowerCase();
      if (u.protocol !== "https:" || (h !== "indeed.com" && !h.endsWith(".indeed.com"))) return null;
      const m = /^\/resumes?\/([A-Za-z0-9_-]{6,120})(?:\/|$)/.exec(u.pathname);
      return m ? m[1] : null;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Diagnóstico sin datos: rutas sin valores. Nunca query, hash ni «;parámetros» (doubleclick mete ahí oref=<URL con token>).
  // ---------------------------------------------------------------------------
  /** Ruta con ids ocultos (segmentos con dígitos o de 16+ caracteres → :id), cortada en el primer «;». */
  function ocultaRuta(p) {
    return String(p || "")
      .split(";")[0]
      .replace(/\/(resumes?)\/[^/]+/gi, "/$1/:id")
      .replace(/\/(?:(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{6,}|[A-Za-z0-9_-]{16,})/g, "/:id")
      .replace(/[^A-Za-z0-9_\/:.-]/g, "")
      .slice(0, 120);
  }

  /** host + ruta oculta de una URL (sin query, hash ni ;params). blob: → «blob:<host>». */
  function rutaSegura(href, base) {
    try {
      const s = String(href || "");
      if (s.startsWith("blob:")) {
        const o = new URL(s.slice(5));
        return `blob:${o.host}`;
      }
      const u = base ? new URL(s, base) : new URL(s);
      if (!/^https?:$/.test(u.protocol)) return `${u.protocol}`;
      return `${u.host}${ocultaRuta(u.pathname)}`;
    } catch {
      return "?";
    }
  }

  /** Solo los NOMBRES de los parámetros de una query o hash («?a=1&b=2» → «a,b»), nunca los valores. */
  function clavesDeParametros(q) {
    const s = String(q || "").replace(/^[?#]\/?/, "");
    if (!s.includes("=")) return s ? "(sin parámetros)" : "-";
    const claves = [...new URLSearchParams(s.split("?").pop())].map(([k]) => k.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40));
    return [...new Set(claves)].join(",") || "-";
  }

  /**
   * Captura del CV que dejó captura-pagina.js (mundo de la página). Solo vale un blob: creado por ESTA página (mismo
   * origen https *.indeed.com) y capturado en el mismo perfil (resumeKey de la ruta igual al de la URL abierta).
   * Devuelve la URL blob o null. La página no puede colar así una URL de fuera.
   */
  function capturaValida(dato, hrefActual) {
    try {
      const d = typeof dato === "string" ? JSON.parse(dato) : dato;
      if (!d || typeof d.url !== "string" || typeof d.ruta !== "string") return null;
      const actual = new URL(hrefActual);
      if (!blobDeIndeed(d.url)) return null;
      if (new URL(d.url.slice(5)).origin !== actual.origin) return null;
      const clave = resumeKeyDeUrl(actual.href);
      if (!clave || resumeKeyDeUrl(actual.origin + d.ruta) !== clave) return null;
      return d.url;
    } catch {
      return null;
    }
  }

  /** Teléfono de 10 dígitos: primero una línea con etiqueta («Phone:»), luego cualquier forma de teléfono. */
  function telefonoDeTexto(texto) {
    const etiquetado = /(?:phone|tel[eé]fono|celular|mobile|cell)\s*[:：]?\s*([+()\d][\d\s().-]{8,})/i.exec(texto);
    const candidatos = [etiquetado && etiquetado[1], (/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/.exec(texto) || [])[0]].filter(Boolean);
    for (const c of candidatos) {
      let d = c.replace(/\D/g, "");
      if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
      if (d.length === 10) return d;
    }
    return null;
  }

  /** «Inventory Coordinator • McAllen, TX» → puesto y ubicación. */
  function datosDeVacante(texto) {
    for (const linea of texto.split("\n")) {
      const m = /^(.+?)\s*[•·|]\s*(.+,\s*[A-Z]{2}(?:\s+\d{5})?)\s*$/.exec(linea.trim());
      if (m) return { puesto: m[1].trim(), ubicacion: m[2].trim() };
    }
    return { puesto: null, ubicacion: null };
  }

  /**
   * Encabezado de la conversación en la bandeja nueva de Indeed: «Applied to Inventory and Warehouse Coordinator in
   * McAllen, TX» → puesto y ciudad. También en español («Se postuló a … en …»). null si no está.
   */
  function vacanteAplicada(texto) {
    const re = /(?:^|\n)\s*(?:applied (?:to|for)|se postul[oó] (?:a|para)|postulado a)\s+(.+?)\s+(?:in|en)\s+([^\n]+?,\s*[A-Z]{2}(?:\s+\d{5})?)\s*(?:$|\n|[•·|])/i;
    const m = re.exec(texto || "");
    return m ? { puesto: m[1].trim(), ubicacion: m[2].trim() } : null;
  }

  /** Tipo de página por la URL: mensajes (bandeja, conversaciones), perfil de Smart Sourcing o solicitudes, o null. */
  function tipoDeUrl(href) {
    let u;
    try {
      u = new URL(href);
    } catch {
      return null;
    }
    const ruta = `${u.pathname}${u.search}${u.hash}`;
    if (/\/(messages?|inbox|conversations?)(\/|$|\?|#)|[?&#](conversationId|threadId)=/i.test(ruta)) return "message";
    // Smart Sourcing (candidatos que uno invita): ruta con «sourcing» o un CV suelto (/resumes/<id>). Suposición: sin URL real.
    if (/sourcing|\/resumes?\/[A-Za-z0-9_-]{6,}|[?&#](resumeId|resumeKey)=/i.test(ruta)) return "sourcing";
    if (/\/(applications?|applicants?|candidates?)(\/|$|\?|#)|[?&#](applicationId|applicantId)=/i.test(ruta)) return "application";
    return null;
  }

  // ---------------------------------------------------------------------------
  // Hora de llamada que pide el candidato («call me at 3», «llámame mañana en la mañana»). Reglas, sin IA. Zona:
  // America/Chicago (la del hub). Devuelve la sugerencia para el panel; el dueño la corrige antes de mandar.
  // ---------------------------------------------------------------------------
  const ZONA = "America/Chicago";
  const DIAS_SEMANA = {
    domingo: 0, sunday: 0, lunes: 1, monday: 1, martes: 2, tuesday: 2, miercoles: 3, wednesday: 3,
    jueves: 4, thursday: 4, viernes: 5, friday: 5, sabado: 6, saturday: 6,
  };
  const pad2 = (n) => String(n).padStart(2, "0");

  /** Fecha y hora de reloj en Chicago de un instante: { y, mo, d, h, mi, dow }. */
  function relojChicago(fecha) {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" })
        .formatToParts(fecha)
        .map((x) => [x.type, x.value]),
    );
    const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
    return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, dow };
  }

  /** El instante (Date) de una hora de reloj de Chicago (el día puede desbordar: d + 1 pasa de mes). */
  function instanteChicago(y, mo, d, h, mi) {
    const guess = Date.UTC(y, mo - 1, d, h, mi);
    let t = guess;
    for (let i = 0; i < 3; i++) {
      const r = relojChicago(new Date(t));
      const diff = Date.UTC(r.y, r.mo - 1, r.d, r.h, r.mi) - guess;
      if (!diff) break;
      t -= diff;
    }
    return new Date(t);
  }

  function normaliza(s) {
    return (s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/\b([ap])\.\s?m\.?/g, "$1m")
      .replace(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g, " ") // teléfonos fuera: sus dígitos no son horas
      .replace(/\s+/g, " ");
  }

  function ajusta(h, mi, sufijo) {
    if (mi > 59) return null;
    if (sufijo === "24") return h <= 23 ? { h, mi } : null;
    if (sufijo === "am" || sufijo === "pm") {
      if (h < 1 || h > 12) return null;
      if (sufijo === "pm" && h < 12) h += 12;
      if (sufijo === "am" && h === 12) h = 0;
      return { h, mi };
    }
    if (h >= 1 && h <= 6) return { h: h + 12, mi }; // «a las 3» = 3 de la tarde (horario laboral)
    if (h >= 7 && h <= 12) return { h, mi };
    return null;
  }

  /** Hora del texto normalizado: { h, mi } (24 h) o null. */
  function horaDe(s) {
    let m = /(?:after|despues de(?: las?)?)\s+(\d{1,2})(?::(\d{2}))?\s?(am|pm)?(?![\d:])/.exec(s);
    if (m) return ajusta(+m[1], m[2] ? +m[2] : 0, m[3]);
    m = /(?:before|antes de(?: las?)?)\s+(\d{1,2})(?::(\d{2}))?\s?(am|pm)?(?![\d:])/.exec(s);
    if (m) {
      const x = ajusta(+m[1], m[2] ? +m[2] : 0, m[3]);
      return x && { h: Math.max(8, x.h - 1), mi: x.mi };
    }
    m = /(?<![\d:])(\d{1,2})(?::(\d{2}))?\s?(am|pm)(?![a-z])/.exec(s);
    if (m) return ajusta(+m[1], m[2] ? +m[2] : 0, m[3]);
    m = /(?<![\d:/])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/.exec(s);
    if (m) return ajusta(+m[1], +m[2], +m[1] > 12 ? "24" : null);
    m = /(?:\bat|\ba las?|\baround|\ba eso de las?|@)\s+(\d{1,2})(?![\d:])/.exec(s);
    if (m) return ajusta(+m[1], 0, null);
    if (/\b(noon|mediodia)\b/.test(s)) return { h: 12, mi: 0 };
    if (/\b(morning|en la manana|por la manana|temprano)\b/.test(s)) return { h: 10, mi: 0 };
    if (/\b(afternoon|en la tarde|por la tarde)\b/.test(s)) return { h: 15, mi: 0 };
    if (/\b(evening|tonight|en la noche|por la noche)\b/.test(s)) return { h: 18, mi: 0 };
    return null;
  }

  /** Día pedido: { mas: días desde hoy } o { dow }, o null. */
  function diaDe(s) {
    if (/\b(pasado manana|day after tomorrow)\b/.test(s)) return { mas: 2 };
    if (/\b(today|hoy|tonight|this (morning|afternoon|evening))\b/.test(s)) return { mas: 0 };
    if (/\btomorrow\b/.test(s)) return { mas: 1 };
    // «mañana» sola es el día siguiente; «en/por la mañana» es la parte del día («mañana en la mañana» = las dos).
    if (/\bmanana\b/.test(s.replace(/\b(en|por|de) la manana\b/g, ""))) return { mas: 1 };
    const m = /\b(domingo|sunday|lunes|monday|martes|tuesday|miercoles|wednesday|jueves|thursday|viernes|friday|sabado|saturday)\b/.exec(s);
    if (m) return { dow: DIAS_SEMANA[m[1]] };
    return null;
  }

  /**
   * Sugerencia de llamada a partir de los mensajes del candidato (el trozo más reciente manda). `ahora` = Date o ISO.
   * Devuelve { iso, fecha: "YYYY-MM-DD", hora: "HH:MM", cita } (hora de Chicago) o null si no pide ninguna.
   */
  function sugerirLlamada(texto, ahora) {
    const base = new Date(ahora || Date.now());
    const trozos = String(texto || "").split(/\n+|(?<=[.!?])\s+/).map((t) => t.trim()).filter(Boolean).reverse();
    for (const trozo of trozos) {
      const s = normaliza(trozo);
      const hora = horaDe(s);
      const dia = diaDe(s);
      if (!hora && !dia) continue;
      const { h, mi } = hora || { h: 10, mi: 0 };
      const hoy = relojChicago(base);
      const mas = dia && dia.mas !== undefined ? dia.mas : dia ? (dia.dow - hoy.dow + 7) % 7 : 0;
      let cuando = instanteChicago(hoy.y, hoy.mo, hoy.d + mas, h, mi);
      // Ya pasó (o faltan menos de 15 min): la siguiente vez — mañana, o la semana que viene si pidió un día de la semana.
      if (cuando.getTime() <= base.getTime() + 15 * 60000 && !(dia && dia.mas > 0)) {
        cuando = instanteChicago(hoy.y, hoy.mo, hoy.d + mas + (dia && dia.dow !== undefined ? 7 : 1), h, mi);
      }
      const r = relojChicago(cuando);
      return { iso: cuando.toISOString(), fecha: r.y + "-" + pad2(r.mo) + "-" + pad2(r.d), hora: pad2(r.h) + ":" + pad2(r.mi), cita: trozo.slice(0, 160) };
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Puesto de RTG Hub para el título de Indeed («Applied to <título> in <ciudad>»).
  // ---------------------------------------------------------------------------
  const VACIAS = new Set(["and", "y", "of", "de", "the", "la", "el", "a", "for", "para", "in", "en"]);
  const SINONIMOS = { rep: "representative", reps: "representative", sr: "senior", whse: "warehouse", inv: "inventory", asst: "assistant", coord: "coordinator" };
  function palabrasDePuesto(s) {
    return new Set(
      normaliza(s).replace(/[^a-z0-9 ]+/g, " ").split(" ").filter((w) => w && !VACIAS.has(w)).map((w) => SINONIMOS[w] || w),
    );
  }

  /**
   * El mejor puesto para un título de Indeed. `recordados` = { título normalizado: puesto } que el dueño ya eligió.
   * Devuelve { puesto, seguro, puntos } (puesto null si no hay lista). Seguro = lo eligió antes, o coincidencia alta y
   * clara (Jaccard ≥ 0,75 y 0,2 por encima del segundo). Si no es seguro, el panel pide que lo revise.
   */
  // Regla fija del dueño (dic 2026): hoy solo contratan dos puestos. Almacén/inventario → Warehouse Associate; todo lo
  // demás → Sales Representative. El selector sigue ahí para cambiarlo a mano.
  const RE_ALMACEN = /warehouse|inventor|almac[eé]n|bodega|forklift|montacarg|stock|picker|packer|shipping|receiving/i;

  function mejorPuesto(titulo, puestos, recordados) {
    const lista = (puestos || []).filter(Boolean);
    if (!lista.length) return { puesto: null, seguro: false, puntos: 0 };
    const fijo = RE_ALMACEN.test(titulo || "") ? "Warehouse Associate" : "Sales Representative";
    if (lista.includes(fijo)) return { puesto: fijo, seguro: true, puntos: 1 };
    const clave = normaliza(titulo || "").trim();
    const antes = recordados && recordados[clave];
    if (antes && lista.includes(antes)) return { puesto: antes, seguro: true, puntos: 1 };
    const a = palabrasDePuesto(titulo);
    const notas = lista
      .map((p) => {
        const b = palabrasDePuesto(p);
        const comun = [...a].filter((w) => b.has(w)).length;
        const union = new Set([...a, ...b]).size || 1;
        return { puesto: p, puntos: comun / union };
      })
      .sort((x, y) => y.puntos - x.puntos);
    const [primero, segundo = { puntos: 0 }] = notas;
    if (!primero.puntos) return { puesto: null, seguro: false, puntos: 0 };
    return { puesto: primero.puesto, seguro: primero.puntos >= 0.75 && primero.puntos - segundo.puntos >= 0.2, puntos: primero.puntos };
  }

  /** Clave con la que se recuerda la elección del dueño para ese título. */
  function claveDeTitulo(titulo) {
    return normaliza(titulo || "").trim();
  }

  /** Calificaciones: las líneas tras el encabezado «Qualifications», separadas por •, hasta el primer enlace de acción. */
  function calificacionesDeTexto(texto) {
    const lineas = texto.split("\n").map((l) => l.trim());
    const i = lineas.findIndex((l) => /^qualifications$|^calificaciones$|^cualificaciones$/i.test(l));
    if (i < 0) return [];
    const out = [];
    for (const l of lineas.slice(i + 1)) {
      if (/see full application|view resume|manage|ver (la )?solicitud|ver (el )?curr[ií]culum|administrar/i.test(l)) break;
      for (const t of l.split(/\s*[•·|]\s*/)) {
        const limpio = t.trim();
        if (limpio && limpio.length <= 60 && !out.includes(limpio)) out.push(limpio);
      }
    }
    return out;
  }

  /** ¿Parece un nombre de persona (2 a 4 palabras, solo letras)? */
  function pareceNombre(s) {
    return RE_NOMBRE.test((s || "").trim());
  }

  /** Enlace https de indeed.com (o subdominio) o null. */
  function enlaceIndeed(href) {
    try {
      const u = new URL(href);
      const h = u.hostname.toLowerCase();
      if (u.protocol !== "https:") return null;
      if (h !== "indeed.com" && !h.endsWith(".indeed.com")) return null;
      return u.toString();
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Perfil del candidato desde Messages (0.6.0): el enlace que pone INDEED en la cabecera de la conversación. Nunca de
  // un mensaje del candidato (enMensaje) ni del resto de la página: un candidato podría pegar el enlace de otra persona.
  // ---------------------------------------------------------------------------
  const HOST_SOURCING = "resumes.indeed.com";
  const HOST_SOLICITUD = "employers.indeed.com";
  const PARAMS_SOLICITUD = ["applicationId", "applicantId", "candidateId"];

  /**
   * Perfil de un enlace (solo https y host EXACTO resumes.indeed.com o employers.indeed.com), o null.
   *   - sourcing: https://resumes.indeed.com/resume/<resumeKey> → externalId src-<resumeKey> (el mismo que el perfil).
   *   - solicitud: employers.indeed.com con ruta de candidato/solicitud (tipoDeUrl «application»), sin «/job(s)/», con
   *     id y además «/view» al final o un parámetro applicationId/applicantId/candidateId. externalId app-<id>, el mismo
   *     que calcula externalIdDe en la página del perfil. Un enlace a la vacante nunca cuenta (daría el mismo id a todos).
   */
  function perfilDeEnlace(href) {
    let u;
    try {
      u = new URL(href);
    } catch {
      return null;
    }
    if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
    const h = u.hostname.toLowerCase();
    if (h === HOST_SOURCING) {
      const clave = resumeKeyDeUrl(u.href);
      return clave ? { tipo: "sourcing", url: u.href, clave, externalId: `src-${clave}` } : null;
    }
    if (h !== HOST_SOLICITUD) return null;
    if (/\/jobs?(\/|$)/i.test(u.pathname) || tipoDeUrl(u.href) !== "application") return null;
    const conParam = PARAMS_SOLICITUD.some((k) => RE_ID.test(u.searchParams.get(k) || ""));
    if (!conParam && !/\/view\/?$/i.test(u.pathname)) return null;
    const id = idDeUrl(u.href);
    if (!id) return null;
    return { tipo: "application", url: u.href, clave: id, externalId: `app-${id}` };
  }

  /**
   * De los controles de la conversación (descriptores { tag, href, zona, enMensaje }), el perfil a abrir o null. Solo
   * enlaces <a> de la cabecera de la conversación y fuera de los mensajes. Si hay varios perfiles DISTINTOS, null (no
   * se adivina).
   */
  function eligePerfil(descs) {
    const vistos = new Map();
    for (const d of descs || []) {
      if (!d || d.tag !== "a" || d.enMensaje || d.zona !== "cabecera") continue;
      const p = perfilDeEnlace(d.href);
      if (p && !vistos.has(p.externalId)) vistos.set(p.externalId, p);
    }
    const lista = [...vistos.values()];
    return lista.length === 1 ? lista[0] : null;
  }

  /**
   * externalId para el envío desde Messages: el del perfil (así Messages y el perfil caen en la misma ficha), salvo
   * que este Chrome ya mandara antes la conversación con su id viejo (msg-…): entonces se sigue usando el viejo para no
   * crear un segundo registro. Sin perfil, el de siempre.
   */
  function externalIdUnificado(idMensaje, perfil, enviados) {
    if (!perfil || !perfil.externalId) return idMensaje;
    if (yaEnviado(enviados, idMensaje)) return idMensaje;
    return perfil.externalId;
  }

  /** ¿La pestaña auxiliar aterrizó en el perfil pedido? Sourcing: mismo resumeKey. Solicitud: employers.indeed.com. */
  function aterrizoEnPerfil(perfil, hrefActual) {
    if (!perfil) return false;
    try {
      const u = new URL(hrefActual);
      if (u.protocol !== "https:") return false;
      if (perfil.tipo === "sourcing") return u.hostname.toLowerCase() === HOST_SOURCING && resumeKeyDeUrl(u.href) === perfil.clave;
      return u.hostname.toLowerCase() === HOST_SOLICITUD && !/login|signin|auth/i.test(u.pathname);
    } catch {
      return false;
    }
  }

  /** Ya se envió este externalId (en el mapa de enviados). */
  function yaEnviado(mapa, id) {
    return Object.prototype.hasOwnProperty.call(mapa || {}, id);
  }

  /** Anota un envío; el mapa conserva solo los últimos `tope` (el orden de inserción de las claves). */
  function anotaEnviado(mapa, id, resultado, tope = 500) {
    const nuevo = { ...(mapa || {}) };
    delete nuevo[id];
    nuevo[id] = { resultado, en: Date.now() };
    const claves = Object.keys(nuevo);
    for (const k of claves.slice(0, Math.max(0, claves.length - tope))) delete nuevo[k];
    return nuevo;
  }

  /** Base del hub: la misma a la que manda background.js (host_permissions del manifest). */
  const HUB = "https://rtg-hub.vercel.app";

  /**
   * Enlace «Abrir perfil en RTG Hub» para la ficha que devolvió el hub, o null. Solo un id con forma de id y solo hacia
   * la base del hub por https; el id no da acceso por sí mismo (la página pide login y permiso de Reclutamiento).
   */
  function enlacePerfil(resultado, base = HUB) {
    const id = resultado && typeof resultado.candidateId === "string" ? resultado.candidateId.trim() : "";
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return null;
    try {
      const b = new URL(base);
      if (b.protocol !== "https:" || b.origin !== new URL(HUB).origin) return null;
      const u = new URL("/recruiting", b.origin);
      u.searchParams.set("candidato", id);
      return u.toString();
    } catch {
      return null;
    }
  }

  const FECHA = { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "America/Chicago" };

  /** Lo que ve el dueño en la notita: resultado en una frase, sin teléfonos ni texto de mensajes. */
  function textoDeResultado(res, nombre) {
    const quien = nombre ? `${nombre}: ` : "";
    if (!res || !res.ok) return `${quien}${(res && res.error) || "Error desconocido."}`;
    const r = res.resultado || {};
    let base;
    switch (r.result) {
      case "created":
        base = "✓ Enviado a RTG Hub · perfil creado";
        break;
      case "noted":
        base = "✓ Enviado a RTG Hub · mensaje anotado";
        break;
      case "duplicate":
        // Solo coincide por nombre: puede ser otra persona; el hub no tocó nada.
        base = /solo por nombre/.test(r.error || "")
          ? "⚠ Hay una ficha con el mismo nombre en RTG Hub: revísala a mano (no se cambió nada ni se agendó)"
          : "✓ Ya estaba en RTG Hub";
        break;
      case "skipped":
        base = /^ya recibido/.test(r.error || "") ? "✓ Ya estaba enviado" : `Omitido: ${r.error || "sin motivo"}`;
        break;
      default:
        base = `Error: ${r.error || "no se pudo procesar"}`;
    }
    if (r.error && /Llamada no agendada/.test(r.error)) base += ` · ${r.error.slice(r.error.indexOf("Llamada no agendada"))}`;
    if (r.scheduledAt) {
      const cuando = new Date(r.scheduledAt).toLocaleString("es-MX", FECHA);
      base += ` · llamada agendada ${cuando}`;
    }
    return quien + base;
  }

  /** Mensaje legible para un código de respuesta del hub. */
  function mensajePorEstado(status) {
    const pistas = {
      400: "El hub rechazó los datos de este elemento.",
      401: "Token incorrecto: abre Opciones y pega el token de nuevo.",
      403: "RTG Hub rechazó el envío (403, origen no permitido). Actualiza la extensión a la versión 0.2.1 o más nueva y recárgala en chrome://extensions.",
      404: "No encontré la ruta del hub (404). Avisa a quien administra RTG Hub.",
      500: "Error dentro de RTG Hub (500). Intenta de nuevo en un minuto; si sigue, copia el diagnóstico y avisa.",
      413: "El envío es demasiado grande.",
      429: "Demasiados envíos seguidos: espera un minuto.",
      503: "El hub no tiene INDEED_BOT_TOKEN configurado.",
    };
    return pistas[status] || `El hub respondió ${status}.`;
  }

  // ---------------------------------------------------------------------------
  // CV: detección del enlace, validación por bytes y textos del panel. Puro (sin DOM) para poder probarlo.
  // ---------------------------------------------------------------------------
  /** Tope del CV que manda la extensión: Vercel corta el cuerpo en ~4,5 MB (el hub acepta 4 MB). */
  const MAX_CV_EXTENSION = 4 * 1024 * 1024;
  const RE_CV = /\b(resume|cv|curr[ií]culum( vitae)?)\b/i;
  const RE_PALABRAS_DIAG = /\b(resume|cv|curr[ií]culum|download|descargar)\b/gi;

  /** Tipo del archivo por sus primeros bytes: PDF «%PDF», DOCX zip «PK», DOC OLE D0 CF 11 E0. */
  function tipoPorFirma(bytes) {
    const b = bytes || [];
    if (b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "pdf";
    if (b.length >= 2 && b[0] === 0x50 && b[1] === 0x4b) return "docx";
    if (b.length >= 4 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return "doc";
    return null;
  }

  /** ¿Se puede mandar este CV? { ok, ext } o { ok: false, motivo }. */
  function validaCvBytes(bytes, max = MAX_CV_EXTENSION) {
    if (!bytes || !bytes.length) return { ok: false, motivo: "el archivo está vacío" };
    if (bytes.length > max) return { ok: false, motivo: `el CV pasa de ${Math.round(max / 1048576)} MB` };
    const ext = tipoPorFirma(bytes);
    if (!ext) return { ok: false, motivo: "Indeed no devolvió un PDF, DOC ni DOCX (quizá es un visor)" };
    return { ok: true, ext };
  }

  /**
   * De los controles de la página (descriptores { tag, texto, aria, href }), el enlace del CV o null. Orden:
   *   1) texto o aria-label que habla de CV/resume, con href https de indeed.com;
   *   2) href de indeed.com cuya ruta contiene «resume».
   * Un botón sin href no sirve (la extensión no pulsa nada en Indeed).
   */
  /**
   * Rutas de descarga de CV de Indeed que se aceptan (solo en https://*.indeed.com). Sin una de estas, no se baja nada
   * con la sesión del usuario aunque el texto diga «resume»:
   *   - /api/…/resume…           (p. ej. /api/ctws/resume/<id>, /api/catws/…/resume/download)
   *   - /…/resume/download…      (p. ej. /c/resume/download?id=…)
   *   - /candidates/…/resume…    (p. ej. /candidates/<id>/resume)
   *   - /resumes/<id>…           (p. ej. /resumes/<id>/pdf)
   */
  const RUTAS_CV = [/^\/api\/.*resume/i, /\/resume\/download\b/i, /^\/candidates\/.+\/resume\b/i, /^\/resumes\/[A-Za-z0-9_-]+/i];

  /** URL https de indeed.com con una ruta de descarga de CV conocida, o null. */
  function rutaDeCvIndeed(href) {
    const url = href ? enlaceIndeed(href) : null;
    if (!url) return null;
    const p = new URL(url).pathname;
    return RUTAS_CV.some((re) => re.test(p)) ? url : null;
  }

  /**
   * Botón propio de Indeed «Download resume» (data-testid download-resume-*): Indeed ya cargó el CV y el enlace es un
   * blob: de la propia página de employers.indeed.com. Un candidato no puede crear un blob: ni poner data-testid, así
   * que solo se acepta ese par (testid de Indeed + blob de un origen https *.indeed.com).
   */
  const RE_TESTID_CV = /^download-resume/i;
  // Smart Sourcing: el icono de descarga no tiene texto; Indeed le pone aria-label/title «Download» o un data-testid con
  // «download». Solo vale junto a un blob: de una página https *.indeed.com (eso no lo puede fabricar un candidato).
  const RE_DESCARGA = /\b(download|descargar)\b/i;
  const RE_TESTID_DESCARGA = /download/i;
  // Solo en el perfil de Sourcing (`sourcing` = true): en Messages un «Download» puede ser un adjunto del candidato.
  const esBotonDescargaIndeed = (d, sourcing) =>
    RE_TESTID_CV.test(d.testid || "") || (!!sourcing && (RE_TESTID_DESCARGA.test(d.testid || "") || RE_DESCARGA.test(d.aria || "")));
  function blobDeIndeed(href) {
    if (typeof href !== "string" || !href.startsWith("blob:")) return null;
    try {
      const o = new URL(href.slice(5));
      const h = o.hostname.toLowerCase();
      if (o.protocol !== "https:" || (h !== "indeed.com" && !h.endsWith(".indeed.com"))) return null;
      return href;
    } catch {
      return null;
    }
  }
  function urlCvDe(d, sourcing) {
    if (d && esBotonDescargaIndeed(d, sourcing) && blobDeIndeed(d.href)) return d.href;
    return d ? rutaDeCvIndeed(d.href) : null;
  }

  /**
   * Puesto a partir del mensaje automático de la empresa: «…applying to our <Puesto> job…» / «…aplicar a nuestro
   * puesto de <Puesto>…». Devuelve null si no hay coincidencia o el texto es demasiado largo para ser un puesto.
   */
  function puestoDeMensajeDeEmpresa(texto) {
    if (!texto) return null;
    const pats = [/applying (?:to|for) (?:our|the) (.{3,80}?) (?:job|position|role)\b/i, /aplicar (?:a|para) (?:nuestro|nuestra|el|la) (?:puesto|vacante|posici[oó]n)(?: de)? (.{3,80}?)[.,!\n]/i];
    for (const re of pats) {
      const m = texto.match(re);
      if (m) {
        const p = m[1].replace(/\s+/g, " ").trim();
        if (p && p.length <= 80 && !/https?:/i.test(p)) return p;
      }
    }
    return null;
  }

  /** Por qué un control no vale como CV (para el diagnóstico), o null si vale. */
  function motivoDescarte(d, sourcing = false) {
    if (d.enMensaje) return "dentro de un mensaje";
    if (!d.href) return "sin enlace";
    const botonIndeed = RE_TESTID_CV.test(d.testid || "");
    if (esBotonDescargaIndeed(d, sourcing) && blobDeIndeed(d.href)) return null;
    if (!enlaceIndeed(d.href)) return d.href.startsWith("blob:") ? "blob sin botón de Indeed" : "fuera de indeed.com";
    if (!rutaDeCvIndeed(d.href)) return "ruta no conocida";
    if (d.zona === "pagina" && !botonIndeed) return "fuera del detalle";
    return null;
  }

  /**
   * De los controles del detalle (descriptores { tag, texto, aria, href, zona, enMensaje }), la URL del CV o null.
   * Solo vale un control que NO está en un mensaje del candidato, dentro del detalle, con ruta de CV conocida de
   * Indeed. Prefiere el que además dice resume/CV en su texto o aria-label.
   */
  function eligeEnlaceCv(descs, sourcing = false) {
    const validos = (descs || []).filter((d) => !motivoDescarte(d, sourcing));
    const porTexto = validos.find((d) => RE_CV.test(d.texto || "") || RE_CV.test(d.aria || ""));
    const deIndeed = validos.find((d) => RE_TESTID_CV.test(d.testid || "")) || validos.find((d) => blobDeIndeed(d.href) && esBotonDescargaIndeed(d, sourcing));
    const d = deIndeed || porTexto || validos[0];
    return d ? urlCvDe(d, sourcing) : null;
  }

  /** ¿Hay un control de CV aunque no tenga enlace? (para decir «es un botón» en vez de «no encontrado»). */
  function hayBotonCv(descs, sourcing = false) {
    return (descs || []).some((d) => RE_CV.test(d.texto || "") || RE_CV.test(d.aria || "") || (sourcing && !d.enMensaje && esBotonDescargaIndeed(d, true)));
  }

  /**
   * Línea de diagnóstico de un control: SOLO las palabras clave (resume/cv/download…) y largos, nunca el resto del
   * texto (un aria-label puede llevar el nombre del candidato). null si no tiene ninguna palabra clave.
   */
  function pistaDiagnostico(d, sourcing = false) {
    const claves = (t) => [...new Set(((t || "").match(RE_PALABRAS_DIAG) || []).map((x) => x.toLowerCase()))];
    const enTexto = claves(d.texto);
    const enAria = claves(d.aria);
    const ruta0 = d.href ? ` href=${rutaSegura(d.href, "https://x.invalid")}` : "";
    let ruta = ruta0;
    const enRuta = /resume/i.test(ruta) ? ["resume"] : [];
    const enTestid = claves((d.testid || "").replace(/[-_]/g, " "));
    if (!enTexto.length && !enAria.length && !enRuta.length && !enTestid.length) return null;
    const motivo = motivoDescarte(d, sourcing);
    ruta += motivo ? ` · descartado: ${motivo}` : " · elegible";
    const parte = (nombre, t, c) => (t ? ` ${nombre}[${c.join(",") || "-"}; largo ${t.length}]` : "");
    return `<${d.tag || "?"}${d.testid ? ` data-testid=${d.testid}` : ""}${d.role ? ` role=${d.role}` : ""}>${parte("texto", d.texto, enTexto)}${parte("aria", d.aria, enAria)}${ruta}`;
  }

  /** Texto del panel para el resultado del CV (de la extensión o del hub). */
  function textoDeCv(r) {
    if (!r) return "CV: sin respuesta";
    if (r.result === "saved") return (r.perfil ? "Perfil de Indeed guardado en RTG Hub" : "CV guardado en RTG Hub") + (r.via ? ` (vía ${String(r.via).slice(0, 40)})` : "");
    if (r.result === "exists") return "CV: la ficha ya tenía CV (no se sobrescribió)";
    if (r.result === "not-found") return "CV no encontrado" + (r.error ? `: ${r.error}` : "");
    return `CV no guardado: ${r.error || "motivo desconocido"}`;
  }

  /** Uint8Array → base64 (para pasar bytes por chrome.runtime.sendMessage, que solo lleva JSON). */
  function aBase64(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  function deBase64(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }


  // ---------------------------------------------------------------------------
  // Descargas de Indeed (0.7.0): el «Indeed profile» PDF de Smart Sourcing no pasa por la página (no hay blob que
  // capturar), así que el worker mira chrome.downloads. Puras para poder probarlas.
  // ---------------------------------------------------------------------------
  const esHostIndeed = (h) => { h = String(h || "").toLowerCase(); return h === "indeed.com" || h.endsWith(".indeed.com"); };

  /**
   * De un DownloadItem ({ url, finalUrl, referrer, mime, filename }) lo que importa, o null si no viene de Indeed:
   *   - https *.indeed.com (se re-baja con la sesión), blob: de un origen https *.indeed.com (lo baja la pestaña), o
   *     data: con referrer https *.indeed.com.
   *   - clave: resumeKey del referrer (la página del perfil) o, si no, de la propia URL. Nunca otros parámetros.
   *   - ruta / refRuta: host + ruta sin query para el diagnóstico.
   */
  function descargaDeIndeed(item) {
    if (!item || typeof item !== "object") return null;
    const url = String(item.finalUrl || item.url || "");
    const ref = String(item.referrer || "");
    let esquema = null;
    try {
      if (url.startsWith("blob:")) {
        const o = new URL(url.slice(5));
        if (o.protocol === "https:" && esHostIndeed(o.hostname)) esquema = "blob";
      } else if (url.startsWith("data:")) {
        const r = new URL(ref);
        if (r.protocol === "https:" && esHostIndeed(r.hostname)) esquema = "data";
      } else {
        const u = new URL(url);
        if (u.protocol === "https:" && esHostIndeed(u.hostname) && !u.username && !u.password) esquema = "https";
      }
    } catch {
      return null;
    }
    if (!esquema) return null;
    const clave = resumeKeyDeUrl(ref) || (esquema === "https" ? resumeKeyDeUrl(url) : null);
    const nombre = String(item.filename || "").split(/[\\/]/).pop();
    return {
      url,
      esquema,
      clave,
      ruta: esquema === "data" ? "data:" : rutaSegura(url),
      refRuta: ref ? rutaSegura(ref) : "-",
      mime: String(item.mime || "").replace(/[^A-Za-z0-9.+\/-]/g, "").slice(0, 80) || "-",
      // Solo si el nombre parece PDF/DOC: «…-profile.pdf» (no el nombre completo: lleva el del candidato).
      extension: (/\.(pdf|docx?)$/i.exec(nombre) || [])[1]?.toLowerCase() || "-",
      perfilIndeed: /-profile\.pdf$/i.test(nombre),
    };
  }

  /** La descarga más reciente para ese resumeKey dentro de la ventana (ms), o null. Sin clave no cuenta nunca. */
  function descargaParaClave(lista, clave, ahora, ventana) {
    if (!clave) return null;
    let mejor = null;
    for (const d of lista || []) {
      if (!d || d.clave !== clave || !(ahora - d.en <= ventana) || d.en > ahora + 1000) continue;
      if (!mejor || d.en > mejor.en) mejor = d;
    }
    return mejor;
  }

  /** Bytes de un data: URL (base64 o texto). null si no es data:. */
  function bytesDeDataUrl(u) {
    const m = /^data:([^,]*?),(.*)$/s.exec(String(u || ""));
    if (!m) return null;
    try {
      if (/;base64$/i.test(m[1])) return deBase64(m[2]);
      const s = decodeURIComponent(m[2]);
      const b = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
      return b;
    } catch {
      return null;
    }
  }

  /**
   * 0.7.1: qué opción del menú de descarga de Indeed pulsar. opciones = [{ texto, dentro }] (dentro: está en
   * isp_action_bar / sourcing-download-menu o en el menú que abrió su flecha). Primero el CV, luego el «Indeed profile»,
   * luego cualquier «PDF». Lo que no está dentro (p. ej. enlaces en mensajes) nunca cuenta. Devuelve { indice, tipo } o null.
   */
  const RE_OPC_CV = /\b(resume|r[ée]sum[ée]|cv|curr[íi]cul(um|o))\b/i;
  const RE_OPC_PERFIL = /\b(profile|perfil)\b/i;
  function eligeOpcionDescarga(opciones, excluye = []) {
    const no = new Set(excluye || []);
    const lista = (opciones || []).map((o, i) => ({ i, t: String((o && o.texto) || "").replace(/\s+/g, " ").trim(), dentro: !!(o && o.dentro) }))
      .filter((o) => o.dentro && o.t && o.t.length <= 80);
    const cv = no.has("cv") ? null : lista.find((o) => RE_OPC_CV.test(o.t) && !RE_OPC_PERFIL.test(o.t));
    if (cv) return { indice: cv.i, tipo: "cv" };
    const pf = no.has("perfil") ? null : lista.find((o) => RE_OPC_PERFIL.test(o.t));
    if (pf) return { indice: pf.i, tipo: "perfil" };
    const pdf = no.has("pdf") ? null : lista.find((o) => /\bpdf\b/i.test(o.t));
    return pdf ? { indice: pdf.i, tipo: "pdf" } : null;
  }

  /**
   * 0.7.8: marca de la pestaña auxiliar en el hash (#rtg-aux). oculta-pagina.js (mundo MAIN, document_start) la ve,
   * la guarda en sessionStorage (sobrevive a redirecciones del mismo origen) y finge visibilidad/foco solo ahí.
   */
  const MARCA_AUX = "rtg-aux";
  function urlAuxiliar(url, nonce) {
    const u = String(url || "");
    if (!u) return u;
    const i = u.indexOf("#");
    const marca = nonce ? `${MARCA_AUX}.${nonce}` : MARCA_AUX;
    return i < 0 ? `${u}#${marca}` : `${u.slice(0, i)}#${marca}`;
  }
  /** 0.8.1: el nonce del trabajo en el hash de la pestaña auxiliar (#rtg-aux.<nonce>) o null. */
  function nonceDeHash(hash) {
    const m = /^#?rtg-aux\.([A-Za-z0-9_-]{8,64})$/.exec(String(hash || ""));
    return m ? m[1] : null;
  }
  /**
   * 0.8.1: ¿este mensaje es del trabajo ACTUAL de la pestaña auxiliar? La pestaña se reutiliza entre perfiles, así que un
   * mensaje tardío del perfil anterior no debe tomarse por el actual: pestaña, nonce y perfil de sender.url deben casar.
   */
  function auxMensajeValido(aux, tabId, nonce, senderUrl) {
    if (!aux || typeof aux.tabId !== "number" || aux.tabId < 0 || aux.tabId !== tabId) return false;
    if (!aux.nonce || nonce !== aux.nonce) return false;
    return aterrizoEnPerfil(aux.perfil, senderUrl);
  }
  /**
   * 0.7.9: dónde va la ventanita del perfil (popup sin foco): esquina inferior derecha de la ventana del dueño, entera
   * dentro de ella (Windows/Chrome no la marcan como oculta si se ve). b = { left, top, width, height } de esa ventana.
   */
  function geometriaVentanaAux(b) {
    const ancho = 420, alto = 600;
    const n = (v, d) => (Number.isFinite(v) ? Math.round(v) : d);
    const left = n(b && b.left, 0), top = n(b && b.top, 0);
    const w = Math.max(ancho, n(b && b.width, 1280)), h = Math.max(alto, n(b && b.height, 800));
    return { width: ancho, height: alto, left: left + w - ancho - 8, top: top + h - alto - 8 };
  }
  /** 0.7.8: ¿toca otro intento del menú? Tras ≥5 s del último clic sin resultado, si queda opción sin probar (máx. 2). */
  function tocaOtroIntento(clicEn, ahora, probadas) {
    const p = probadas || [];
    if (!clicEn || p.length >= 2) return false;
    return ahora - clicEn >= 5000;
  }

  /** Línea del diagnóstico con lo último que vio chrome.downloads (solo host+ruta, sin query ni nombre). */
  function lineaDescarga(r) {
    if (!r) return "Descargas de Indeed vistas: ninguna (desde que se cargó la extensión)";
    const hace = Math.max(0, Math.round((Date.now() - (r.en || 0)) / 1000));
    return `Descargas de Indeed vistas: ${r.esquema} ${r.ruta} · referrer ${r.refRuta} · mime ${r.mime} · .${r.extension}${r.perfilIndeed ? " (Indeed profile)" : ""} · mismo perfil: ${r.mismoPerfil ? "sí" : "no"} · resultado: ${String(r.resultado || "pendiente").slice(0, 120)} · hace ${hace} s`;
  }

  /**
   * 0.7.2: por qué la pestaña auxiliar (Messages → perfil de Sourcing oculto) no trajo el CV, en una línea para el panel.
   * e = { version, aterrizo, flecha, menu (texto de ultimoMenu), opcion (tipo pulsado o null), descarga (texto del worker) }.
   * Sin nombres de archivo ni queries: solo etapas y lo que ya sale del diagnóstico.
   */
  function motivoAuxiliar(e) {
    const x = e || {};
    const v = `[v${String(x.version || "?").slice(0, 12)}] `;
    if (!x.aterrizo) return `${v}la ventana del perfil no llegó al perfil de Sourcing (¿sesión de Indeed o redirección?)`;
    if (!x.flecha) return `${v}el perfil abrió pero no apareció la flecha de descarga de Indeed`;
    if (!x.opcion) return `${v}menú de descarga sin opción CV/perfil/PDF (${String(x.menu || "sin menú").slice(0, 160)})`;
    const extra = `${x.elemento ? ` · opción: ${String(x.elemento).slice(0, 160)}` : ""}${x.intentos ? ` · intentos: ${Number(x.intentos)} (${(x.probadas || []).join("→")}, ventana aparte)` : ""}${x.visibilidad ? ` · ventana: ${String(x.visibilidad).slice(0, 10)}, rAF ${x.raf ? "sí" : "no"}` : ""}${x.pagina ? ` · página: ${String(x.pagina).slice(0, 120)}` : ""}`;
    const menu = ` · menú: ${String(x.menu || "sin menú").replace(/^opciones: /, "").slice(0, 160)}`;
    return `${v}se pulsó «${x.opcion}» en el menú de Indeed${extra}${menu}${x.descarga ? `; ${String(x.descarga).slice(0, 200)}` : ""}`;
  }

  /**
   * 0.7.2: lo que vio chrome.downloads desde que se abrió la pestaña auxiliar, para el motivo: ninguna descarga, una
   * con otra clave (o sin clave: el referrer no trae /resume/<key>) o la del perfil y su resultado.
   */
  function resumenDescargasAux(lista, clave, desde) {
    const vistas = (lista || []).filter((d) => d && d.en >= desde);
    if (!vistas.length) return "Chrome no vio ninguna descarga de Indeed";
    const mia = vistas.filter((d) => d.clave === clave).pop();
    if (mia) return `descarga del perfil vista: ${String(mia.resultado || "pendiente").slice(0, 120)}`;
    const d = vistas[vistas.length - 1];
    return `Chrome vio una descarga de Indeed pero ${d.clave ? "de otro perfil" : "sin clave de perfil en el referrer"} (${d.esquema} ${d.ruta} · referrer ${d.refRuta}); no se usó`;
  }


  // ---------------------------------------------------------------------------
  // 0.7.3: Indeed no siempre «descarga» el PDF: puede abrirlo en otra pestaña (window.open / enlace target=_blank) o
  // con un <a download> sobre un blob. captura-pagina.js deja en <html data-rtg-url> la URL que la página quiso abrir.
  // ---------------------------------------------------------------------------
  /** Atributos del elemento pulsado en el menú, sin datos personales: etiqueta, role, testid, host+ruta oculta, download, target. */
  function describeOpcion(d) {
    if (!d) return "?";
    const p = [String(d.tag || "?").toLowerCase().slice(0, 10)];
    if (d.role) p.push(`role=${String(d.role).slice(0, 20)}`);
    if (d.testid) p.push(`testid=${String(d.testid).replace(/[^\w.-]/g, "").slice(0, 40)}`);
    if (d.href) p.push(`href=${rutaSegura(d.href, d.base)}`);
    if (d.download != null) p.push("download");
    if (d.target) p.push(`target=${String(d.target).slice(0, 12)}`);
    if (d.anclaDentro) p.push("con <a> dentro");
    return p.join(" ").slice(0, 200);
  }

  /**
   * Valida lo que dejó captura-pagina.js en data-rtg-url: { url, via, ruta, en }. Solo https *.indeed.com, blob: del
   * MISMO origen o data:application/pdf; mismo resumeKey que la página abierta y posterior a `desde`. → { url, via } o null.
   */
  function urlAbiertaValida(dato, hrefActual, desde = 0) {
    try {
      const d = typeof dato === "string" ? JSON.parse(dato) : dato;
      if (!d || typeof d.url !== "string" || typeof d.ruta !== "string") return null;
      if (!(Number(d.en) >= desde)) return null;
      const actual = new URL(hrefActual);
      const clave = resumeKeyDeUrl(actual.href);
      if (!clave || resumeKeyDeUrl(actual.origin + d.ruta) !== clave) return null;
      const via = String(d.via || "?").replace(/[^\w .-]/g, "").slice(0, 30);
      if (/^data:application\/(pdf|octet-stream)[;,]/i.test(d.url)) return { url: d.url, via };
      if (blobDeIndeed(d.url)) return new URL(d.url.slice(5)).origin === actual.origin ? { url: d.url, via } : null;
      const u = enlaceIndeed(d.url);
      if (!u) return null;
      // La propia página del perfil no es un archivo.
      if (new URL(u).hostname.toLowerCase() === HOST_SOURCING && resumeKeyDeUrl(u) === clave && !/\.(pdf|docx?)$|download|pdf|export/i.test(new URL(u).pathname)) return null;
      return { url: u, via };
    } catch {
      return null;
    }
  }

  /** URL de una pestaña que abrió la pestaña auxiliar: { esquema, url } si es https *.indeed.com o blob: de Indeed; si no null. */
  function urlDePestanaHija(url) {
    const s = String(url || "");
    if (blobDeIndeed(s)) return { esquema: "blob", url: s };
    if (/^data:application\/(pdf|octet-stream)[;,]/i.test(s)) return { esquema: "data", url: s };
    const u = enlaceIndeed(s);
    return u ? { esquema: "https", url: u } : null;
  }


  // ---------------------------------------------------------------------------
  // 0.7.5: modo «Grabar descarga manual» y respaldo «descárgalo tú y lo adjunto». Puras para poder probarlas.
  // ---------------------------------------------------------------------------
  const esHostIndeedOCdn = (h) => { h = String(h || "").toLowerCase(); return esHostIndeed(h) || ["indeed-cdn.com","indeedcdn.com"].some((d) => h === d || h.endsWith("." + d)); };

  /** Patrón del nombre de archivo sin datos personales: «Jose-Salas-profile.pdf» → «*-profile.pdf», «resume (1).pdf» → «resume*.pdf». */
  function patronNombre(filename) {
    const n = String(filename || "").split(/[\\/]/).pop();
    if (!n) return "-";
    const ext = (/\.([A-Za-z0-9]{1,5})$/.exec(n) || [])[1];
    const e = ext ? `.${ext.toLowerCase()}` : "";
    if (/-profile\.pdf$/i.test(n)) return "*-profile.pdf";
    if (/^resume/i.test(n)) return `resume*${e}`;
    if (/resume|cv\b/i.test(n)) return `*resume*${e}`;
    return e ? `*${e}` : "*(sin extensión)";
  }

  /**
   * 0.8.2: a qué candidato está armado el respaldo manual («src-<resumeKey>» o «app-<id>»), o null si no se sabe. Un id
   * viejo de Messages (msg-…) no dice nada del perfil: entonces cuenta el enlace del perfil que se pidió para él.
   */
  function perfilDelArmado(externalId, urlPerfil) {
    if (typeof externalId !== "string") return null;
    if (/^(src|app)-/.test(externalId)) return externalId;
    const p = perfilDeEnlace(urlPerfil);
    return p ? p.externalId : null;
  }

  /**
   * 0.8.2: de qué perfil salió una descarga, con el mismo formato, o null si no se puede saber: la página desde la que se
   * bajó (referrer) o el resumeKey de la propia URL. Si las dos dicen personas distintas, null. Nunca se adivina por la
   * hora, la pestaña ni el nombre del archivo.
   */
  function perfilDeLaDescarga(item) {
    if (!item || typeof item !== "object") return null;
    const ref = String(item.referrer || "");
    const url = String(item.finalUrl || item.url || "");
    const p = perfilDeEnlace(ref);
    const claveRef = resumeKeyDeUrl(ref);
    const claveUrl = resumeKeyDeUrl(url);
    const deRef = p ? p.externalId : claveRef ? `src-${claveRef}` : null;
    const deUrl = claveUrl ? `src-${claveUrl}` : null;
    if (deRef && deUrl && deRef !== deUrl) return null;
    return deRef || deUrl;
  }

  /** 0.8.2: ¿la descarga es del candidato armado? «si» solo con prueba; «otro» = es de otro perfil; «no-se-sabe». */
  function descargaEsDelArmado(item, perfilArmado) {
    const suyo = perfilDeLaDescarga(item);
    if (!suyo || !perfilArmado) return "no-se-sabe";
    return suyo === perfilArmado ? "si" : "otro";
  }

  /** 0.8.2: lo que se le dice al dueño cuando una descarga NO se adjunta. */
  function textoDescargaNoAdjuntada(motivo) {
    const porque = motivo === "otro" ? "es del perfil de otro candidato" : "no pude comprobar que sea de este candidato";
    return `No adjunté la descarga: ${porque}. El archivo sigue en tu carpeta de Descargas; si es de este candidato, súbelo a mano en su ficha de RTG Hub.`;
  }

  /**
   * Descarga aceptada en la ventana manual (60 s tras un fallo, o mientras se graba): más amplia que descargaDeIndeed.
   *   - https de *.indeed.com o de un host indeed-cdn; blob: de un origen https de esos hosts; data: (cualquier referrer).
   * La validez real se mira por bytes (validaCvBytes) antes de subir.
   */
  function descargaManual(item) {
    if (!item || typeof item !== "object") return null;
    const url = String(item.finalUrl || item.url || "");
    let esquema = null;
    try {
      if (url.startsWith("blob:")) {
        const o = new URL(url.slice(5));
        if (o.protocol === "https:" && esHostIndeedOCdn(o.hostname)) esquema = "blob";
      } else if (url.startsWith("data:")) {
        let r = null;
        try { r = new URL(String(item.referrer || "")); } catch { r = null; }
        if (r && r.protocol === "https:" && esHostIndeed(r.hostname)) esquema = "data";
      } else {
        const u = new URL(url);
        if (u.protocol === "https:" && esHostIndeedOCdn(u.hostname) && !u.username && !u.password) esquema = "https";
      }
    } catch {
      return null;
    }
    if (!esquema) return null;
    const ref = String(item.referrer || "");
    return {
      url, esquema,
      clave: resumeKeyDeUrl(ref) || (esquema === "https" ? resumeKeyDeUrl(url) : null),
      ruta: esquema === "data" ? "data:" : rutaSegura(url),
      refRuta: ref ? rutaSegura(ref) : "-",
      mime: String(item.mime || "").replace(/[^A-Za-z0-9.+\/-]/g, "").slice(0, 80) || "-",
      extension: (/\.(pdf|docx?)$/i.exec(String(item.filename || "")) || [])[1]?.toLowerCase() || "-",
      perfilIndeed: /-profile\.pdf$/i.test(String(item.filename || "")),
      nombre: patronNombre(item.filename),
    };
  }

  /** Línea de la grabación para una descarga (cualquier origen): esquema + host/ruta oculta, mime y patrón de nombre. */
  function lineaGrabaDescarga(item) {
    const url = String((item && (item.finalUrl || item.url)) || "");
    const esq = url.startsWith("blob:") ? "blob" : url.startsWith("data:") ? "data" : "https";
    const ruta = esq === "data" ? `data:${(/^data:([^;,]*)/.exec(url) || [])[1] || ""}` : rutaSegura(url);
    const ok = descargaManual(item) ? "aceptada" : "NO aceptada";
    return `descarga ${esq} ${ruta} · referrer ${item && item.referrer ? rutaSegura(item.referrer) : "-"} · mime ${String((item && item.mime) || "-").replace(/[^A-Za-z0-9.+\/-]/g, "").slice(0, 60)} · nombre ${patronNombre(item && item.filename)} · ${ok}`;
  }

  /** Quita datos personales de un texto de la página: correos, números, y las palabras del nombre dado. Tope 60. */
  function enmascara(texto, nombres = []) {
    let s = String(texto || "").replace(/\s+/g, " ").trim();
    s = s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[correo]").replace(/\d[\d\s().-]*\d|\d/g, "#");
    for (const n of nombres) {
      for (const p of String(n || "").split(/\s+/).filter((x) => x.length >= 2)) {
        s = s.replace(new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[nombre]");
      }
    }
    return s.length > 60 ? `${s.slice(0, 60)}…` : s;
  }

  /** Petición de red para la grabación: MÉTODO host/ruta-oculta ?nombres-de-parámetros → status tipo. */
  function lineaRed(r) {
    if (!r) return "";
    const u = String(r.url || "");
    let q = "";
    try { q = new URL(u, "https://x.invalid").search; } catch { q = ""; }
    const params = q ? ` ?${clavesDeParametros(q)}` : "";
    const ruta = u.startsWith("data:") ? "data:" : rutaSegura(u, "https://x.invalid");
    const tipo = String(r.tipo || "-").split(";")[0].replace(/[^A-Za-z0-9.+\/-]/g, "").slice(0, 60) || "-";
    return `${r.via || "fetch"} ${String(r.metodo || "GET").toUpperCase().slice(0, 7)} ${ruta}${params} → ${r.status ?? "?"} ${tipo}`;
  }


  // ---------------------------------------------------------------------------
  // 0.8.0: cola de perfiles/CV en segundo plano. Funciones puras: el worker guarda la cola en chrome.storage.local y la
  // procesa una a una en UNA ventana auxiliar reutilizada. Nada de lo que haga el dueño en su pestaña la cancela.
  //   trabajo = { id (= externalId), url, nombre, estado: "pendiente"|"corriendo"|"listo"|"fallo", intentos,
  //               proximo (ms), creado, inicio, fin, result, error, tabId (pestaña que lo pidió, solo para avisar) }
  // ---------------------------------------------------------------------------
  const COLA_MAX_INTENTOS = 3;
  const COLA_BACKOFF_MS = 30000; // 30 s, 60 s, 120 s…
  const COLA_ATASCO_MS = 90000; // un trabajo «corriendo» más de esto se da por atascado (worker reiniciado, pestaña colgada)
  const COLA_GUARDA_MS = 24 * 60 * 60 * 1000; // los terminados se recuerdan 24 h (deduplicado)
  const COLA_MAX_TERMINADOS = 60;

  const colaTerminado = (t) => t.estado === "listo" || t.estado === "fallo";

  /**
   * Añade un trabajo. Devuelve { cola, estado }: "encolado", "ya-en-cola" (pendiente o corriendo), "ya-listo" (ya se
   * guardó o la ficha ya tenía CV) o "reencolado" (había fallado del todo: el dueño lo vuelve a pedir).
   */
  function colaAgrega(cola, nuevo, ahora) {
    const lista = Array.isArray(cola) ? cola.slice() : [];
    const i = lista.findIndex((t) => t.id === nuevo.id);
    const base = { id: nuevo.id, url: nuevo.url, nombre: String(nuevo.nombre || "").slice(0, 80), tabId: typeof nuevo.tabId === "number" ? nuevo.tabId : null };
    if (i >= 0) {
      const v = lista[i];
      if (v.estado === "pendiente" || v.estado === "corriendo") {
        lista[i] = { ...v, tabId: base.tabId ?? v.tabId, nombre: base.nombre || v.nombre };
        return { cola: lista, estado: "ya-en-cola" };
      }
      if (v.estado === "listo") return { cola: lista, estado: "ya-listo" };
      lista[i] = { ...v, ...base, estado: "pendiente", intentos: 0, proximo: ahora, error: null, result: null, inicio: null, fin: null };
      return { cola: lista, estado: "reencolado" };
    }
    lista.push({ ...base, estado: "pendiente", intentos: 0, proximo: ahora, creado: ahora, inicio: null, fin: null, result: null, error: null });
    return { cola: lista, estado: "encolado" };
  }

  /** El siguiente trabajo que toca (pendiente y con su hora de reintento cumplida, el más antiguo primero) o null. */
  function colaSiguiente(cola, ahora) {
    const l = (cola || []).filter((t) => t.estado === "pendiente" && (t.proximo || 0) <= ahora);
    l.sort((a, b) => (a.proximo || 0) - (b.proximo || 0) || (a.creado || 0) - (b.creado || 0));
    return l[0] || null;
  }

  /** ¿Cuándo vuelve a tocar algo? ms del próximo pendiente, o null si no queda nada pendiente. */
  function colaProximo(cola) {
    const l = (cola || []).filter((t) => t.estado === "pendiente").map((t) => t.proximo || 0);
    return l.length ? Math.min(...l) : null;
  }

  function colaMarcaCorriendo(cola, id, ahora) {
    return (cola || []).map((t) => (t.id === id ? { ...t, estado: "corriendo", inicio: ahora, intentos: (t.intentos || 0) + 1 } : t));
  }

  /** ¿Vale la pena reintentar? Sí ante fallos (red, tiempo, ventana cerrada, Indeed lento); no si ya está o no hay CV. */
  function colaReintentable(r) {
    if (!r) return true;
    if (r.result === "saved" || r.result === "exists") return false;
    if (r.result === "not-found") return true; // Indeed a veces tarda en dar el menú de descarga: otro intento
    if (/token|no es de Indeed|datos no válidos|4 MB|no es PDF/i.test(String(r.error || ""))) return false;
    return true;
  }

  /** Cierra un intento: listo, fallo definitivo o de vuelta a pendiente con espera creciente (backoff). */
  function colaTermina(cola, id, r, ahora) {
    return (cola || []).map((t) => {
      if (t.id !== id) return t;
      const result = (r && r.result) || "failed";
      const error = r && r.error ? String(r.error).slice(0, 300) : null;
      if (result === "saved" || result === "exists") return { ...t, estado: "listo", result, error: null, fin: ahora };
      if (colaReintentable(r) && (t.intentos || 0) < COLA_MAX_INTENTOS) {
        return { ...t, estado: "pendiente", result, error, proximo: ahora + COLA_BACKOFF_MS * 2 ** Math.max(0, (t.intentos || 1) - 1) };
      }
      return { ...t, estado: "fallo", result, error, fin: ahora };
    });
  }

  /**
   * Al arrancar el worker (o en el vigilante): lo que quedó «corriendo» sin dueño vuelve a pendiente (cuenta como intento
   * fallido) y los terminados viejos se olvidan. vivo = id del trabajo que este worker sí está corriendo (o null).
   */
  function colaRepara(cola, ahora, vivo = null) {
    let l = (cola || []).map((t) => {
      if (t.estado !== "corriendo" || t.id === vivo) return t;
      if (vivo === null || ahora - (t.inicio || 0) > COLA_ATASCO_MS) return colaTermina([t], t.id, { result: "failed", error: "se interrumpió (atascado o la extensión se reinició)" }, ahora)[0];
      return t;
    });
    l = l.filter((t) => !colaTerminado(t) || ahora - (t.fin || t.creado || 0) < COLA_GUARDA_MS);
    const term = l.filter(colaTerminado).sort((a, b) => (b.fin || 0) - (a.fin || 0));
    const sobran = new Set(term.slice(COLA_MAX_TERMINADOS).map((t) => t.id));
    return l.filter((t) => !sobran.has(t.id));
  }

  /** Cuentas para el icono y el panel. */
  function colaResumen(cola) {
    const r = { pendientes: 0, corriendo: 0, listos: 0, fallos: 0 };
    for (const t of cola || []) {
      if (t.estado === "pendiente") r.pendientes++;
      else if (t.estado === "corriendo") r.corriendo++;
      else if (t.estado === "listo") r.listos++;
      else if (t.estado === "fallo") r.fallos++;
    }
    return r;
  }

  /** Texto del número en el icono: los que faltan (pendientes + corriendo); «!» si no falta nada pero algo falló hoy. */
  function colaBadge(cola) {
    const r = colaResumen(cola);
    const n = r.pendientes + r.corriendo;
    if (n) return { texto: n > 99 ? "99+" : String(n), color: "#1f5fbf" };
    if (r.fallos) return { texto: "!", color: "#c62828" };
    return { texto: "", color: "#1f5fbf" };
  }

  /** Líneas del panel: los últimos trabajos (más recientes primero), sin URL. */
  function colaLineas(cola, max = 6) {
    const l = (cola || []).slice().sort((a, b) => (b.creado || 0) - (a.creado || 0)).slice(0, max);
    const icono = { pendiente: "⏳", corriendo: "⟳", listo: "✓", fallo: "✗" };
    return l.map((t) => {
      const nom = t.nombre || t.id;
      if (t.estado === "pendiente") return `${icono.pendiente} ${nom}: en cola${t.intentos ? ` (reintento ${t.intentos + 1})` : ""}`;
      if (t.estado === "corriendo") return `${icono.corriendo} ${nom}: bajando CV…`;
      if (t.estado === "listo") return `${icono.listo} ${nom}: ${t.result === "exists" ? "ya tenía CV" : "CV guardado"}`;
      return `${icono.fallo} ${nom}: ${String(t.error || "falló").slice(0, 70)}`;
    });
  }

  const API = {
    describeOpcion, urlAbiertaValida, urlDePestanaHija,
    motivoAuxiliar, resumenDescargasAux,
    resumeKeyDeUrl, ocultaRuta, rutaSegura, clavesDeParametros, capturaValida,
    rutaDeCvIndeed, blobDeIndeed, puestoDeMensajeDeEmpresa, motivoDescarte, MAX_CV_EXTENSION, tipoPorFirma, validaCvBytes, eligeEnlaceCv, hayBotonCv, pistaDiagnostico, textoDeCv, aBase64, deBase64,
    hashCorto, idDeUrl, tipoDeUrl, mejorPuesto, claveDeTitulo, sugerirLlamada, instanteChicago, relojChicago, vacanteAplicada, externalIdDe, telefonoDeTexto, datosDeVacante, calificacionesDeTexto,
    perfilDeEnlace, eligePerfil, externalIdUnificado, aterrizoEnPerfil, urlAuxiliar, nonceDeHash, auxMensajeValido, geometriaVentanaAux, tocaOtroIntento, MARCA_AUX,
    descargaDeIndeed, descargaParaClave, descargaManual, perfilDelArmado, perfilDeLaDescarga, descargaEsDelArmado, textoDescargaNoAdjuntada, patronNombre, lineaGrabaDescarga, enmascara, lineaRed, bytesDeDataUrl, lineaDescarga, eligeOpcionDescarga,
    colaAgrega, colaSiguiente, colaProximo, colaMarcaCorriendo, colaReintentable, colaTermina, colaRepara, colaResumen, colaBadge, colaLineas,
    COLA_MAX_INTENTOS, COLA_BACKOFF_MS, COLA_ATASCO_MS,
    HUB, enlacePerfil, pareceNombre, enlaceIndeed, yaEnviado, anotaEnviado, textoDeResultado, mensajePorEstado,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  globalThis.RTGNucleo = API;
})();

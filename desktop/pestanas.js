"use strict";

// ============================================================
// Pestañas dentro de la app de escritorio (1.7.0, experimental, solo admins).
//
// Aquí vive SOLO el estado: qué pestañas hay, cuál está activa, el límite, el orden, qué se guarda al cerrar y cuándo
// se duerme una pestaña de fondo. No depende de Electron, así que se prueba con vitest
// (src/lib/desktop-pestanas.test.ts). Las vistas (WebContentsView) y la barra las maneja main.js.
//
// Reglas:
//   · Máximo LIMITE pestañas (6).
//   · La primera es la PRINCIPAL: no se cierra, no se mueve y nunca se duerme. Es la única que da avisos,
//     sonidos y notificaciones (las demás van en silencio), y la que usan el fichaje, la red y la actualización.
//   · Las pestañas de fondo siguen VIVAS (1.7.4). Hasta la 1.7.3 se descargaban a los 5 min sin usarse y al volver
//     cargaban de cero: era lo que el dueño veía como «se vuelve a cargar, como si perdiera la conexión». Ahora solo se
//     DUERME una (se cierra su página, se guarda la URL) si a la PC le queda menos de MEMORIA_MINIMA_MB de memoria
//     libre, y entonces la que lleva más tiempo sin usarse (al menos DORMIR_MS), de una en una.
//   · Al cerrar la app se guardan las URLs; al abrir, se recuperan solo las de nuestro sitio, con el nombre que dice su
//     ruta (1.7.7: antes decían «Cargando…» hasta tocarlas), y se cargan solas de una en una detrás de la activa.
// ============================================================

const LIMITE = 6;
const DORMIR_MS = 60 * 60 * 1000;
const MEMORIA_MINIMA_MB = 1024;
/** Para cargar sola una recuperada tiene que sobrar algo más: cargarla para dormirla luego no sirve de nada. */
const MEMORIA_PARA_CARGAR_MB = 1536;
/** Lo que se espera a que el sitio conteste a una carga que empezó la app. */
const TOPE_DE_CARGA_MS = 45_000;
const REINTENTO_MS = 5_000;
/** Dos caídas de la misma página en este rato: no se vuelve a levantar sola. */
const ENTRE_CAIDAS_MS = 5 * 60_000;

/**
 * El nombre de una pestaña por su ruta: el mismo título que pone la página al cargar. Es una lista cerrada y no sale de lo
 * que hubiera escrito: ni el título ni la dirección se enseñan ni se guardan, que pueden llevar un cliente o una orden.
 */
const NOMBRES = [
  ["/home/chat", "iFloor Chat"], ["/home/notificaciones", "Notification Center"], ["/customers", "RTG CUSTOMERS"], ["/erp", "RTG Inventory"],
  ["/estimator", "RTG QUOTE BUILDER"], ["/leads", "RTG LEADS"], ["/operaciones", "Warehouse Ops"], ["/promos", "RTG PROMOS"],
  ["/recruiting", "RTG HR Management"], ["/timetracker", "RTG Time Tracker"], ["/ringcentral", "RingCentral"],
  ["/security", "Central Hub Monitoring"], ["/surveys", "QR Codes"], ["/app-draft", "App Draft"], ["/login", "RTG Hub"],
];
function nombreDeRuta(url) {
  let ruta = "";
  try { ruta = new URL(url).pathname; } catch { return "RTG Hub"; }
  const n = NOMBRES.find(([r]) => ruta === r || ruta.startsWith(r + "/"));
  return n ? n[1] : "Order & Dispatch";
}

/** Una pestaña nueva. */
function pestana(id, url, extra = {}) {
  // carga: null | "cargando" | "fallo". porCargar: recuperada, espera su turno para cargarse sola.
  return { id, url, titulo: "", icono: null, dormida: false, ultimaVez: 0, carga: null, porCargar: false, ...extra };
}

/** Estado inicial: solo la principal. */
function crear(inicio) {
  return { pestanas: [pestana(1, inicio, { principal: true })], activa: 1, sig: 2 };
}

const indiceDe = (e, id) => e.pestanas.findIndex((p) => p.id === id);
const lleno = (e) => e.pestanas.length >= LIMITE;

/**
 * Abre una pestaña. Devuelve { estado, id } o, si ya hay LIMITE, { estado (igual), id: null, lleno: true }.
 * `junto`: id de la pestaña desde la que se abre; la nueva va justo a su derecha (como Chrome). Sin él, al final.
 */
function nueva(e, url, { activar = true, junto = null, ahora = 0 } = {}) {
  if (lleno(e)) return { estado: e, id: null, lleno: true };
  const id = e.sig;
  const p = pestana(id, url, { ultimaVez: ahora });
  const pestanas = e.pestanas.slice();
  const i = junto == null ? -1 : indiceDe(e, junto);
  if (i >= 0) pestanas.splice(i + 1, 0, p); else pestanas.push(p);
  return { estado: { pestanas, activa: activar ? id : e.activa, sig: id + 1 }, id, lleno: false };
}

/** Cierra una pestaña. La principal no se cierra. Si era la activa, pasa a la de su derecha (o izquierda). */
function cerrar(e, id) {
  const i = indiceDe(e, id);
  if (i < 0 || e.pestanas[i].principal) return e;
  const pestanas = e.pestanas.filter((p) => p.id !== id);
  let activa = e.activa;
  if (activa === id) activa = (pestanas[i] || pestanas[i - 1] || pestanas[0]).id;
  return { ...e, pestanas, activa };
}

/** Activa una pestaña (y la despierta). */
function activar(e, id, ahora = 0) {
  if (indiceDe(e, id) < 0) return e;
  return {
    ...e,
    activa: id,
    pestanas: e.pestanas.map((p) => (p.id === id ? { ...p, dormida: false, porCargar: false, ultimaVez: ahora } : p.id === e.activa ? { ...p, ultimaVez: ahora } : p)),
  };
}

/** Ctrl+Tab (+1) / Ctrl+Shift+Tab (-1): la siguiente o la anterior, dando la vuelta. */
function vecina(e, paso) {
  const n = e.pestanas.length;
  const i = indiceDe(e, e.activa);
  return e.pestanas[(((i + paso) % n) + n) % n].id;
}

/** Ctrl+1..8: esa posición (si existe). Ctrl+9: la última, como en Chrome. */
function porNumero(e, n) {
  if (n === 9) return e.pestanas[e.pestanas.length - 1].id;
  const p = e.pestanas[n - 1];
  return p ? p.id : null;
}

/** Arrastrar para reordenar. La principal se queda primera: nada pasa delante de ella y ella no se mueve. */
function mover(e, id, destino) {
  const i = indiceDe(e, id);
  if (i < 0 || e.pestanas[i].principal) return e;
  const d = Math.max(1, Math.min(e.pestanas.length - 1, Math.trunc(destino)));
  if (d === i) return e;
  const pestanas = e.pestanas.slice();
  const [p] = pestanas.splice(i, 1);
  pestanas.splice(d, 0, p);
  return { ...e, pestanas };
}

/** Cambios que llegan de la página (url, título, icono) o de main.js (dormida). */
function actualiza(e, id, cambios) {
  return { ...e, pestanas: e.pestanas.map((p) => (p.id === id ? { ...p, ...cambios } : p)) };
}

/**
 * La que toca dormir ahora (como mucho UNA, la más olvidada), o []. Con memoria libre de sobra, nunca ninguna. Con la
 * PC sin memoria: ni la principal, ni la activa, ni las ya dormidas, ni las usadas en la última hora (DORMIR_MS).
 */
function aDormir(e, ahora, libreMb, ms = DORMIR_MS) {
  if (!(libreMb < MEMORIA_MINIMA_MB)) return [];
  return e.pestanas
    .filter((p) => !p.principal && p.id !== e.activa && !p.dormida && ahora - (p.ultimaVez || 0) >= ms)
    .sort((a, b) => (a.ultimaVez || 0) - (b.ultimaVez || 0))
    .slice(0, 1)
    .map((p) => p.id);
}

/** Lo que se guarda al cerrar: solo URLs (y cuál estaba activa). Nada de títulos ni de sesión. */
function paraGuardar(e) {
  return { urls: e.pestanas.map((p) => p.url), activa: Math.max(0, indiceDe(e, e.activa)) };
}

/**
 * Lo guardado, de vuelta. Desconfía del fichero: solo URLs http(s) de nuestro sitio (`esNuestro`), como mucho LIMITE.
 * La principal siempre existe (si no hay nada válido, con `inicio`). Las demás nacen DORMIDAS y por cargar: la que
 * estaba activa se despierta en main.js al activarla, y las otras se cargan de una en una (`siguienteACargar`).
 */
function desdeGuardado(guardado, esNuestro, inicio) {
  const valida = (u) => {
    if (typeof u !== "string") return false;
    try { const x = new URL(u); return (x.protocol === "https:" || x.protocol === "http:") && esNuestro(u); } catch { return false; }
  };
  const urls = (guardado && Array.isArray(guardado.urls) ? guardado.urls : []).filter(valida).slice(0, LIMITE);
  const principal = guardado && Array.isArray(guardado.urls) && valida(guardado.urls[0]) ? guardado.urls[0] : inicio;
  // Si la primera guardada no valía, la principal arranca en el inicio y las válidas van detrás.
  const resto = principal === urls[0] ? urls.slice(1) : urls.slice(0, LIMITE - 1);
  let e = crear(principal);
  for (const u of resto) e = nueva(e, u, { activar: false }).estado;
  e = { ...e, pestanas: e.pestanas.map((p) => (p.principal ? p : { ...p, dormida: true, porCargar: true })) };
  const a = guardado && Number.isInteger(guardado.activa) ? guardado.activa : 0;
  const objetivo = e.pestanas[a] || e.pestanas[0];
  return { ...e, activa: objetivo.id };
}

/**
 * La recuperada que toca cargar ahora, o null. De una en una: con otra cargando, se espera. Las que se durmieron por falta
 * de memoria no son `porCargar`: esas vuelven al tocarlas.
 */
function siguienteACargar(e) {
  if (e.pestanas.some((p) => p.carga === "cargando")) return null;
  const p = e.pestanas.find((x) => x.porCargar && x.dormida);
  return p ? p.id : null;
}

/** ¿Hay memoria para cargar otra? Sin medida, sí. */
const cabeOtra = (libreMb) => !(libreMb < MEMORIA_PARA_CARGAR_MB);

/** Con poca memoria, las que faltaban se quedan en pausa, con su nombre, hasta que las toquen. */
function dejaEnPausa(e) {
  return { ...e, pestanas: e.pestanas.map((p) => (p.porCargar ? { ...p, porCargar: false } : p)) };
}

/** Una carga falló, no contestó o su página se cayó. Una vez se reintenta sola; luego se pregunta, si se está viendo, o queda dicho en la pestaña. */
function trasFallar({ intentos, activa }) {
  return intentos < 1 ? "reintenta" : activa ? "pregunta" : "fallo";
}

/** Lo que se lee en la pestaña y al pasar el ratón: siempre su nombre, y si no está lista, por qué. */
function rotulo(p) {
  const nombre = p.titulo || nombreDeRuta(p.url);
  if (p.carga === "fallo") return { texto: nombre + " · no cargó", pista: nombre + " (no cargó: se reintenta al abrirla o al volver la conexión)" };
  if (p.dormida) return { texto: nombre, pista: nombre + (p.porCargar ? " (se carga en un momento)" : " (en pausa: se carga al abrirla)") };
  return { texto: nombre, pista: nombre + (p.carga === "cargando" ? " (cargando…)" : "") };
}

/** El título de la pestaña: el de la página sin el «RTG Hub |» del principio, que se repetiría en todas. */
function tituloDePestana(t) {
  const s = String(t || "").trim();
  const sin = s.replace(/^(RTG Hub|iFloor)\s*[|·—–-]\s*/i, "").trim();
  return sin || s || "RTG Hub";
}

/**
 * ¿Ese window.open / enlace va a una pestaña nueva? Solo si es nuestro y Chromium lo pidió como pestaña
 * (target=_blank sin medidas, Ctrl+clic, clic central). Un window.open con medidas («new-window», p. ej. la grabadora)
 * sigue siendo una ventana aparte, como hoy.
 */
function vaAPestana(disposicion) {
  return disposicion === "foreground-tab" || disposicion === "background-tab";
}

/**
 * 1.7.1: descanso del fichaje. `conBloqueo`: ids de las pestañas que ahora muestran la pantalla de bloqueo.
 * Devuelve la pestaña que debe quedar delante (la activa si ya lo muestra; si no, la principal o la primera que lo
 * tenga), o null si no hay descanso. Mientras haya descanso la barra se esconde y esa vista tapa TODA la ventana.
 */
function pestanaDelDescanso(e, conBloqueo) {
  const ids = (conBloqueo || []).filter((id) => indiceDe(e, id) >= 0);
  if (!ids.length) return null;
  if (ids.includes(e.activa)) return e.activa;
  const principal = e.pestanas.find((p) => p.principal);
  return principal && ids.includes(principal.id) ? principal.id : ids[0];
}

/** Alto de la barra: 0 si está plegado o si hay descanso (la vista tapa toda la ventana). */
function altoDeBarra(alto, { plegado = false, descanso = false } = {}) {
  return plegado || descanso ? 0 : alto;
}

/** ¿Arranca la app en modo pestañas? Solo si la última respuesta firme del sitio fue «admin» y no está apagado. */
function modoAlArrancar(conf) {
  return !!(conf && conf.admin === true && conf.activado !== false);
}

module.exports = {
  MEMORIA_PARA_CARGAR_MB, TOPE_DE_CARGA_MS, REINTENTO_MS, ENTRE_CAIDAS_MS, nombreDeRuta, siguienteACargar, cabeOtra, dejaEnPausa, trasFallar, rotulo,
  LIMITE, DORMIR_MS, MEMORIA_MINIMA_MB, crear, nueva, cerrar, activar, vecina, porNumero, mover, actualiza, aDormir,
  paraGuardar, desdeGuardado, tituloDePestana, vaAPestana, modoAlArrancar,
  pestanaDelDescanso, altoDeBarra,
};

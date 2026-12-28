import { cualCierra, esBuscador, llegaTarde, mismaPantalla, seVeEncima, type Nivel, type Respuesta } from "./regla";

// ============================================================
// El «Atrás» de Android: qué hay abierto en la pantalla y cómo se cierra.
//
// No hay un componente común de ventana (son más de cien, cada una con su marcado), así que se cierra como lo haría la
// persona: con SU botón de cerrar o tocando fuera. Así corren las preguntas de «¿descartar?» que ya tiene cada una. No se
// manda un Escape general: lo oirían a la vez todas las ventanas abiertas y se cerrarían varias.
//
// Marcas para lo que no se puede adivinar:
//   data-atras-cierra    este es el botón que cierra la ventana.
//   data-atras-pagina    sin nada abierto, «Atrás» pulsa este botón en vez de retroceder (un formulario por pasos).
//   data-atras-guarda    "propia": la ventana va a preguntar ella. "fotos": las fotos ya se guardaron al elegirlas.
//   data-atras-escrito   hay algo que se perdería y no es un campo (fotos sin adjuntar).
//   data-atras-conserva  lo escrito aquí se queda guardado mientras no se cambie de pantalla.
// ============================================================

/** Ni la ✕ ni Escape las quitan: «Atrás» tampoco. */
const BLOQUEOS = ".play-bloqueo, [data-bloqueo-escritorio], [data-bloqueo-del-hub]";
const VENTANAS = [
  ".overlay", ".lb", ".ld-velo", ".rafaga", ".foto-reg-fondo", ".est-vista-previa", ".rcpt-overlay", ".notif-centro:not(.en-linea)",
  ".chat-panel", ".chat-entrada-panel", ".chat-mensaje.editando", ".fixed.inset-0", "[role=dialog]", "[role=alertdialog]",
].join(",");
const MENUS = [
  ".col-menu", ".fab-menu", ".addr-menu", ".switch-panel:not(.en-pagina)", ".notif-panel", ".tt-campana-panel", ".avisos-de-ruta-panel",
  ".tt-calfiltro-menu", "[role=menu]", "details.menu-acciones[open]", "details.menu-de-grupos[open]",
].join(",");
/** Los del chat que solo oyen Escape desde dentro, y ahí mismo lo paran. */
const CON_ESCAPE = ".chat-campo-lista, .chat-buscar-panel";
/** Lo escrito aquí no se pierde al cerrar o al moverse dentro de la misma pantalla. El cuadro del chat guarda sus borradores. */
const CONSERVA = "[data-atras-conserva], .chat-cuadro";
const MAPAS = ".leaflet-container, .gm-style, .mapboxgl-map";

type Tipo = "bloqueo" | "ventana" | "menu" | "escape";
interface Capa { el: HTMLElement; tipo: Tipo }
export interface Pregunta { de: "capa" | "pagina"; siSale: () => void }

// ---- Lo escrito ------------------------------------------------------------------------------------------------------
const alEntrar = new WeakMap<Element, string>();
const tocados = new Set<HTMLElement>();
/** Listas, casillas y selectores de foto que se han usado. Solo los mira la actualización: «Atrás» no pregunta por ellos. */
const elegidos = new Set<HTMLElement>();
let vigilantes = 0;
/** Desde 2026-12-27 también se vigila en la computadora, donde una página vive días: los campos que ya no están no se guardan. */
const apunta = (en: Set<HTMLElement>, el: HTMLElement) => {
  if (en.size >= 40 && !en.has(el)) for (const x of en) if (!x.isConnected) en.delete(x);
  en.add(el);
};
const valorDe = (el: Element): string =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : el.textContent ?? "";
const CAMPO = "input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]), textarea, [contenteditable=true]";

/** Apunta en qué campos se escribe. Hace falta antes de preguntar si algo se pierde. */
export function vigila(): () => void {
  const entra = (e: Event) => { const el = e.target; if (el instanceof HTMLElement && el.matches(CAMPO) && !alEntrar.has(el)) alEntrar.set(el, valorDe(el)); };
  const escribe = (e: Event) => { const el = e.target; if (el instanceof HTMLElement && el.matches(CAMPO)) apunta(tocados, el); };
  const firma = (e: Event) => { const el = e.target; if (el instanceof HTMLCanvasElement && !el.closest(MAPAS)) apunta(tocados, el); };
  const elige = (e: Event) => { const el = e.target; if (el instanceof HTMLElement && el.matches("select, input[type=checkbox], input[type=radio], input[type=range]")) apunta(elegidos, el); };
  // Desde que se abre la cámara, no desde que vuelve con la foto: al volver, la app mira enseguida si puede pedir la actualización.
  const abreFoto = (e: Event) => { const el = e.target; if (el instanceof HTMLInputElement && el.type === "file") apunta(elegidos, el); };
  const oye = { capture: true, passive: true } as const;
  document.addEventListener("focusin", entra, oye);
  document.addEventListener("input", escribe, oye);
  document.addEventListener("change", escribe, oye);
  document.addEventListener("pointerdown", firma, oye);
  document.addEventListener("change", elige, oye);
  document.addEventListener("click", abreFoto, oye);
  vigilantes++;
  return () => {
    document.removeEventListener("focusin", entra, oye);
    document.removeEventListener("input", escribe, oye);
    document.removeEventListener("change", escribe, oye);
    document.removeEventListener("pointerdown", firma, oye);
    document.removeEventListener("change", elige, oye);
    document.removeEventListener("click", abreFoto, oye);
    // Lo apuntado es de todos los que vigilan: solo se borra al irse el último.
    if (--vigilantes === 0) { tocados.clear(); elegidos.clear(); }
  };
}

function conAlgo(el: HTMLElement): boolean {
  if (el instanceof HTMLCanvasElement) return true;
  if (el instanceof HTMLInputElement && el.type === "file") return true;   // muchos lo vacían al leerla; la foto sigue en la ventana
  const v = valorDe(el);
  if (!v.trim() || v === alEntrar.get(el)) return false;
  return !el.closest("[role=search], .buscador-con-borrar, .col-menu-search")
    && !esBuscador({ tipo: el instanceof HTMLInputElement ? el.type : "", pista: `${el.getAttribute("placeholder") ?? ""} ${el.getAttribute("aria-label") ?? ""}` });
}

function escritos(): HTMLElement[] {
  for (const el of tocados) if (!el.isConnected) tocados.delete(el);
  return [...tocados].filter(conAlgo);
}

/** ¿Se perdería algo al cerrar esta ventana sin que ella misma lo pregunte? */
function sePierdeEn(capa: HTMLElement): boolean {
  const conGuarda = capa.closest("[data-atras-guarda]") ?? capa.querySelector(":scope > [data-atras-guarda]");
  const guarda = conGuarda?.getAttribute("data-atras-guarda");
  if (guarda === "propia") return false;
  if (capa.matches("[data-atras-escrito]") || capa.querySelector("[data-atras-escrito]")) return true;
  if (capa.closest(CONSERVA)) return false;
  return escritos().some((el) => capa.contains(el) && !(guarda === "fotos" && el instanceof HTMLInputElement && el.type === "file"));
}

/** ¿Y al salir de la página? Aquí solo cuenta el texto: una fecha o un mapa suelen ser un filtro. */
function sePierdeAlSalir(destino: string | null): boolean {
  const seQueda = mismaPantalla(location.href, destino);
  const cuenta = (el: Element) => !(seQueda && el.closest(CONSERVA));
  if ([...document.querySelectorAll("[data-unsaved]")].some(cuenta)) return true;
  return escritos().some((el) => cuenta(el) && !(el instanceof HTMLCanvasElement)
    && !(el instanceof HTMLInputElement && /^(file|date|month|week|time|datetime-local|color)$/.test(el.type)));
}

/**
 * Va a otra pantalla sin que la persona cierre antes lo que tiene abierto (tocó un aviso). Si algo se perdería, pregunta.
 * Con una pantalla que no se cierra a mano (actualización obligatoria), no va a ninguna parte.
 */
export function saltaA(destino: string, { pregunta, sigue }: { pregunta: (p: Pregunta) => void; sigue: () => void }): void {
  if ([...document.querySelectorAll(BLOQUEOS)].some(seVe)) return;
  if (sePierdeAlSaltar(destino)) pregunta({ de: "pagina", siSale: sigue }); else sigue();
}

/** Como al salir, y además lo de las ventanas abiertas: fotos, firmas, fechas, y las que iban a preguntar ellas al cerrarse. */
function sePierdeAlSaltar(destino: string): boolean {
  if (sePierdeAlSalir(destino)) return true;
  if (mismaPantalla(location.href, destino)) return false;
  if (document.querySelector("[data-atras-escrito], [data-atras-guarda=propia]")) return true;
  return escritos().some((el) => { const v = el.closest<HTMLElement>(VENTANAS); return !!v && sePierdeEn(v); });
}

/**
 * Actualizar cierra la app entera: cuenta lo mismo que al saltar a otra pantalla (también el borrador del chat, que vive en
 * memoria) y lo elegido en una ventana sin guardar. Un campo vacío, un buscador, un filtro o una ventana abierta no cuentan.
 */
export function sePierdeAlActualizar(): boolean {
  if (sePierdeAlSaltar("")) return true;
  for (const el of elegidos) if (!el.isConnected) elegidos.delete(el);
  return [...elegidos].some((el) => (el instanceof HTMLInputElement && el.type === "file") || !!el.closest(".overlay, [aria-modal=true], .fixed.inset-0"));
}

// ---- Qué está arriba -------------------------------------------------------------------------------------------------
function seVe(el: Element): boolean {
  return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
}

function pilaDe(el: Element, orden: Map<Element, number>): Nivel[] {
  const pila: Nivel[] = [];
  for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
    const s = getComputedStyle(e);
    const suelto = s.position !== "static" && s.zIndex !== "auto";
    if (e === el || suelto || s.position === "fixed" || s.position === "sticky" || s.opacity !== "1" || s.transform !== "none" || s.filter !== "none" || s.isolation === "isolate") {
      pila.unshift({ z: suelto ? Number(s.zIndex) || 0 : 0, orden: orden.get(e) ?? 0 });
    }
  }
  return pila;
}

function tapaLaPantalla(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return getComputedStyle(el).position === "fixed" && r.width >= innerWidth * 0.95 && r.height >= innerHeight * 0.95;
}
/** El «Cargando…» de la ficha de una orden, sin un solo botón: con mala señal puede quedarse ahí, y a la segunda se le deja salir. */
const soloCarga = (el: Element) => !!el.querySelector(":scope > [aria-busy=true]") && !el.querySelector("button");
const esModal = (el: Element) => (tapaLaPantalla(el) || el.getAttribute("aria-modal") === "true") && !soloCarga(el);

/** Las que ya se intentaron cerrar, sin un botón suyo, y siguen ahí. Si no tapan la pantalla, no se quedan con «Atrás» para siempre. */
const intentadas = new WeakSet<Element>();

function capaDeArriba(): Capa | null {
  const capas: Capa[] = [];
  const agrega = (selector: string, tipo: Tipo) => {
    for (const el of document.querySelectorAll<HTMLElement>(selector)) if (seVe(el) && !capas.some((c) => c.el === el)) capas.push({ el, tipo });
  };
  agrega(BLOQUEOS, "bloqueo");
  agrega(MENUS, "menu");
  agrega(CON_ESCAPE, "escape");
  agrega(VENTANAS, "ventana");
  // El .modal de dentro de un .overlay es la misma ventana que su fondo: manda el fondo.
  const suyas = capas.filter((c) => !(c.tipo === "ventana" && c.el.matches("[role=dialog], [role=alertdialog]") && c.el.parentElement?.matches(VENTANAS)))
    .filter((c) => !intentadas.has(c.el) || esModal(c.el));
  if (suyas.length < 2) return suyas[0] ?? null;
  const orden = new Map([...document.querySelectorAll("*")].map((el, i) => [el, i] as const));
  const conPila = suyas.map((c) => ({ c, pila: pilaDe(c.el, orden) }));
  return conPila.reduce((a, b) => (seVeEncima(b.pila, a.pila) ? b : a)).c;
}

// ---- Cerrarla --------------------------------------------------------------------------------------------------------
function botonQueCierra(capa: HTMLElement): HTMLButtonElement | null {
  const marcado = [...capa.querySelectorAll<HTMLButtonElement>("button[data-atras-cierra]")].find(seVe);
  if (marcado) return marcado;
  const botones = [...capa.querySelectorAll<HTMLButtonElement>("button")].filter(seVe);
  const campo = [...capa.querySelectorAll("input, textarea, select")].find(seVe);
  const i = cualCierra(botones.map((b) => ({
    texto: b.textContent ?? "", rotulo: b.getAttribute("aria-label") ?? b.getAttribute("title"),
    peligro: b.matches(".btn-danger"),
    tieneCampoAntes: !!campo && !!(campo.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING),
  })));
  return i >= 0 ? botones[i] : null;
}

const suelta = (el: Element, tipo: "mousedown" | "pointerdown") =>
  el.dispatchEvent(tipo === "mousedown" ? new MouseEvent(tipo, { bubbles: true, cancelable: true }) : new PointerEvent(tipo, { bubbles: true, cancelable: true }));

function cierra({ el, tipo }: Capa, boton: HTMLButtonElement | null) {
  if (!boton) intentadas.add(el);
  if (tipo === "escape") {
    const oye = el.closest(".chat-campo")?.querySelector("textarea") ?? el;
    oye.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  } else if (boton) {
    boton.click();
  } else if (el instanceof HTMLDetailsElement) {
    el.open = false;
  } else if (tipo === "menu") {
    // Unos menús ponen detrás un fondo que los cierra; los demás oyen el toque en cualquier otra parte.
    const fondo = el.previousElementSibling;
    if (fondo instanceof HTMLElement && tapaLaPantalla(fondo)) fondo.click();
    else { suelta(document.documentElement, "pointerdown"); suelta(document.documentElement, "mousedown"); }
  } else {
    // Tocar el fondo. La ventana que no se cierra así lo ignora, como con el dedo.
    suelta(el, "mousedown");
    el.click();
  }
}

// ---- La pregunta de la cáscara ---------------------------------------------------------------------------------------
type Funcion = (pasos: number, destino: string | null, enviado: number) => Respuesta;
declare global { interface Window { __ifloorAtras?: Funcion } }

/**
 * Pone `window.__ifloorAtras`. Contesta YA y actúa después: varias ventanas preguntan con `window.confirm`, que para la
 * página; si se cerrara antes de contestar, la cáscara creería que está colgada y retrocedería por debajo de la pregunta.
 */
export function instalaAtras({ idioma, pregunta }: { idioma: () => "en" | "es"; pregunta: (p: Pregunta) => void }): () => void {
  const dejaDeVigilar = vigila();
  const luego = (f: () => void) => { setTimeout(f, 0); };
  const atras: Funcion = (pasos, destino, enviado) => {
    if (llegaTarde(enviado, Date.now())) return "tarde";
    const capa = capaDeArriba();
    if (capa?.tipo === "bloqueo") return "bloqueado";
    if (capa) {
      const boton = capa.tipo === "escape" ? null : botonQueCierra(capa.el);
      if (boton?.disabled) return "hecho";   // está guardando: se espera
      if (sePierdeEn(capa.el)) luego(() => pregunta({ de: "capa", siSale: () => cierra(capa, boton) }));
      else luego(() => cierra(capa, boton));
      return "hecho";
    }
    const dePagina = [...document.querySelectorAll<HTMLButtonElement>("button[data-atras-pagina]")].find(seVe);
    if (dePagina) { if (!dePagina.disabled) luego(() => dePagina.click()); return "hecho"; }
    // Sin página a la que volver, la app solo pasa al fondo y no se pierde nada: no hay qué preguntar.
    if (pasos < 0 && sePierdeAlSalir(destino)) {
      luego(() => pregunta({ de: "pagina", siSale: () => history.go(pasos) }));
      return "hecho";
    }
    return idioma() === "es" ? "libre:es" : "libre:en";
  };
  window.__ifloorAtras = atras;
  return () => { dejaDeVigilar(); if (window.__ifloorAtras === atras) delete window.__ifloorAtras; };
}

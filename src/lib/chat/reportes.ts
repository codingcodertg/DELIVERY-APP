import { FAULT_TYPES } from "@/lib/faltas-de-ventas";
import { isoInTZ, shiftDateISO } from "@/lib/utils";
import type { OrdenBreve } from "./registros-fuente";

/**
 * iFloor Chat · los reportes de órdenes (476), la parte PURA: leer lo que se escribe en el canal, sugerir el tipo, encontrar a la
 * persona y la orden, y las consultas. Reglas fijas: ni inteligencia artificial ni servicios de fuera. Lo que no se entiende se
 * deja a la vista en la tarjeta; nunca se adivina. Lo prueba reportes.test.ts.
 */

// ---- Los tipos ------------------------------------------------------------------------------------------------------
/** Los ocho de faltas de ventas y cuatro más. La base (476) tiene la misma lista. */
export const TIPOS_DE_REPORTE = [
  ...FAULT_TYPES,
  { id: "order_not_entered", en: "Order not entered", es: "Orden sin capturar" },
  { id: "entered_late", en: "Entered late", es: "Capturada tarde" },
  { id: "missing_information", en: "Missing information", es: "Falta información" },
  { id: "other", en: "Other", es: "Otro" },
] as const;
export type TipoDeReporte = (typeof TIPOS_DE_REPORTE)[number]["id"];
export const esTipoDeReporte = (x: unknown): x is TipoDeReporte => TIPOS_DE_REPORTE.some((t) => t.id === x);
export const etiquetaDeReporte = (id: string, lang: "en" | "es"): string => TIPOS_DE_REPORTE.find((t) => t.id === id)?.[lang] ?? id;

// ---- Lo que viaja ---------------------------------------------------------------------------------------------------
/** Alguien a quien YO puedo reportar (la base decide quién). */
export interface PersonaReportable { id: string; nombre: string; tienda: string | null; puesto: string | null }
export interface DatosDeReporte {
  tipo: TipoDeReporte; texto: string; pendiente: boolean;
  orden_id: string | null;
  /** Lo que se escribió, si no se encontró (o hay más de una). */
  orden_texto: string | null;
  /** id null: ese nombre no es de nadie, o es de varios. */
  personas: { escrito: string; id: string | null }[];
}
export interface PersonaDelReporte {
  escrito: string; id: string | null; nombre: string | null;
  /** Su fila en el expediente, cuando ya está guardado. */
  historial: string | null; anulado_en: string | null; anulado_por: string | null; anulado_motivo: string | null;
}
export interface Reporte {
  id: string; conversacion_id: string; origen_id: string; tarjeta_id: string; autor_id: string | null; autor_nombre: string;
  estado: "por_confirmar" | "guardado" | "cancelado"; version: number;
  tipo: TipoDeReporte; texto: string; pendiente: boolean; orden_id: string | null; orden_texto: string | null; orden_fecha: string | null;
  creado_en: string; guardado_en: string | null; guardado_por_nombre: string | null;
  /** Puedo moverlo: lo escribí yo, o soy admin. */
  puedo: boolean;
  fotos: number; personas: PersonaDelReporte[];
}
/** Un reporte guardado, visto desde UNA persona. */
export interface RenglonDeReporte {
  historial_id: string; reporte_id: string; tarjeta_id: string; en: string; empleado_id: string | null; empleado: string; tipo: TipoDeReporte; texto: string;
  orden_id: string | null; orden_texto: string | null; orden_fecha: string | null; pendiente: boolean; autor_nombre: string; fotos: number;
  anulado_en: string | null; anulado_motivo: string | null;
}
export const API_REPORTE = "/api/chat/reporte";
export type AccionDeReporte =
  | { accion: "proponer"; mensaje: string; datos: DatosDeReporte }
  | { accion: "editar"; id: string; version: number; datos: DatosDeReporte }
  | { accion: "guardar"; id: string; version: number }
  | { accion: "cancelar"; id: string }
  | { accion: "ligar"; id: string; orden: string }
  | { accion: "anular"; historial: string; motivo: string };

export const LARGO_DEL_TEXTO = 2000, LARGO_DEL_MOTIVO = 500, PERSONAS_POR_REPORTE = 20;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NULO = String.fromCharCode(0);
const esId = (x: unknown): x is string => typeof x === "string" && UUID.test(x);
const esTexto = (x: unknown, max: number): x is string => typeof x === "string" && [...x].length <= max && !x.includes(NULO);
const esObjeto = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

function leeDatos(x: unknown): DatosDeReporte | null {
  if (!esObjeto(x) || !esTipoDeReporte(x.tipo) || !esTexto(x.texto, LARGO_DEL_TEXTO) || typeof x.pendiente !== "boolean") return null;
  const { orden_id = null, orden_texto = null, personas } = x;
  if ((orden_id !== null && !esId(orden_id)) || (orden_texto !== null && !esTexto(orden_texto, 80))) return null;
  if (!Array.isArray(personas) || personas.length > PERSONAS_POR_REPORTE) return null;
  const lista: DatosDeReporte["personas"] = [];
  for (const p of personas) {
    if (!esObjeto(p) || !esTexto(p.escrito, 80) || (p.id !== null && !esId(p.id)) || (p.id !== null && lista.some((y) => y.id === p.id))) return null;
    lista.push({ escrito: p.escrito, id: p.id });
  }
  return { tipo: x.tipo, texto: x.texto.trim(), pendiente: x.pendiente, orden_id, orden_texto, personas: lista };
}
/** Lo que llega a la ruta, armado solo con las claves que se conocen; o null. */
export function leeAccionDeReporte(x: unknown): AccionDeReporte | null {
  if (!esObjeto(x)) return null;
  if (x.accion === "anular") {
    const motivo = esTexto(x.motivo, LARGO_DEL_MOTIVO) ? x.motivo.trim() : "";
    return esId(x.historial) && motivo ? { accion: "anular", historial: x.historial, motivo } : null;
  }
  if (x.accion === "proponer") { const datos = leeDatos(x.datos); return esId(x.mensaje) && datos ? { accion: "proponer", mensaje: x.mensaje, datos } : null; }
  if (!esId(x.id)) return null;
  if (x.accion === "cancelar") return { accion: "cancelar", id: x.id };
  if (x.accion === "ligar") return esId(x.orden) ? { accion: "ligar", id: x.id, orden: x.orden } : null;
  if (!Number.isSafeInteger(x.version) || (x.version as number) < 1) return null;
  const version = x.version as number;
  if (x.accion === "guardar") return { accion: "guardar", id: x.id, version };
  const datos = x.accion === "editar" ? leeDatos(x.datos) : null;
  return datos ? { accion: "editar", id: x.id, version, datos } : null;
}

// ---- Las palabras ---------------------------------------------------------------------------------------------------
const plano = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’´]/g, "'").trim();
const partes = (s: string): string[] => plano(s).split(/[^\p{L}\p{N}']+/u).filter(Boolean);

const MAL = "(?:wrong|incorrect|bad|equivocad\\w*|mal|incorrect\\w*|erronea?o?)";
const cerca = (a: string, b: string) => new RegExp("\\b(?:" + a + "\\b.{0,30}\\b" + b + "|" + b + "\\b.{0,30}\\b" + a + ")\\b");
const CAPTURAR = "(?:enter(?:ed|ing)?|input(?:ted)?|captur\\w*|ingres\\w*|met(?:er|io|ieron|ido)|registr\\w*|sub(?:ir|io|ieron|ido)|pon(?:er|erla)|put|add(?:ed)?|upload(?:ed)?)";
/** En orden: gana la primera. Lo concreto (dirección, teléfono) va antes que «no la metió», que puede hablar de cualquier dato. */
const PISTAS: readonly [TipoDeReporte, RegExp][] = [
  ["duplicate_order", /\b(duplicat\w*|duplicad\w*|duplico|twice|dos veces|doble)\b/],
  ["wrong_address", cerca(MAL, "(?:address|direccion)")],
  ["wrong_phone", cerca(MAL, "(?:phone|telefono|cell|celular)")],
  ["wrong_material", cerca(MAL, "(?:material|quantity|quantities|cantidad(?:es)?|product[os]*|item|sku|color)")],
  ["missing_information", /\b(missing (the |some )?(info\w*|details?|address|phone|data)|(info\w*|address|phone) (is |was )?missing|incomplet\w*|falt(a|o|aba|an|aron) (la |el |los |las )?(info\w*|datos|direccion|telefono)|sin (la |el )?(info\w*|datos|direccion|telefono)|no (address|phone))\b/],
  ["entered_late", new RegExp("\\b(?:" + CAPTURAR + "\\b.{0,40}\\b(?:late|tarde)|(?:late|tarde)\\b.{0,20}\\b" + CAPTURAR + "|late entry)\\b")],
  ["order_not_entered", new RegExp("\\b(?:fail\\w*|forgot|forgets?|didn'?t|did not|never|not|no|nunca|olvid\\w*|sin|falto)\\b.{0,25}\\b" + CAPTURAR + "\\b")],
  ["last_minute_change", /\b(last[ -]minute|ultimo minuto|ultima hora|same[ -]day change)\b/],
  ["not_rescheduling", /\b(re-?schedul\w*|reprogram\w*|didn'?t fix|did not fix|no (lo |la )?corrigi\w*)\b/],
  ["cancellation", /\b(cancel\w*)\b/],
  ["bad_delivery", /\b(bad delivery|mala entrega|delivery (problem|issue)|problema (de|con) (la )?entrega)\b/],
];
const pista = (texto: string): TipoDeReporte | null => { const s = plano(texto).replace(/\s+/g, " "); return PISTAS.find(([, r]) => r.test(s))?.[0] ?? null; };
/** El tipo que se propone; en la tarjeta se puede cambiar. */
export const sugiereTipo = (texto: string): TipoDeReporte => pista(texto) ?? "other";

// ---- Las personas ---------------------------------------------------------------------------------------------------
/** Quiénes se llaman así: el del nombre entero; si no, los que tienen esas palabras; si no, los que las empiezan (desde tres letras). */
export function personasQue<T extends { nombre: string }>(escrito: string, gente: readonly T[]): T[] {
  const pedido = partes(escrito);
  if (!pedido.length) return [];
  const de = gente.map((g) => ({ g, suyas: partes(g.nombre) }));
  const enteros = de.filter((x) => x.suyas.join(" ") === pedido.join(" "));
  if (enteros.length) return enteros.map((x) => x.g);
  const palabras = de.filter((x) => pedido.every((p) => x.suyas.includes(p)));
  if (palabras.length) return palabras.map((x) => x.g);
  return pedido.every((p) => p.length >= 3) ? de.filter((x) => pedido.every((p) => x.suyas.some((s) => s.startsWith(p)))).map((x) => x.g) : [];
}

// ---- El reporte -----------------------------------------------------------------------------------------------------
export interface ReporteLeido { orden: string | null; pendiente: boolean; personas: string[]; texto: string }

const EMPIEZA = /^\s*(?:report|reporte|reportar)(?![\p{L}\p{N}])[\s:,.\-]*/iu;
/** ¿Quiere ser un reporte? Aunque después no se entienda. */
export const pareceReporte = (texto: string): boolean => EMPIEZA.test(texto);

const COD = "(?:[A-Z]{0,5}-?\\d[A-Z0-9]*(?:-[A-Z0-9]+)*)";
/** La orden al principio de un trozo: con o sin «orden», «factura», «PO» y «#». */
const ORDEN = new RegExp("^(?:the |la |el )?(?:(order|orden|ord|factura|invoice|inv|p\\.?o\\.?)(?: (?:number|numero|número|no|num)\\b\\.?)?[ :]*)?#?\\s*(" + COD + ")(?![\\p{L}\\p{N}])[\\s:.\\-]*", "iu");
const NUM = "(?:\\s+(?:number|numero|número|no|num|#)(?![\\p{L}])\\.?)?", ORD = "(?:order|orden)";
const PENDIENTE = new RegExp("^(?:the |la |con )?(?:(?:pending|pendiente)(?:\\s+(?:de\\s+)?" + ORD + ")?" + NUM + "|(?:pending|pendiente)" + NUM + "\\s+(?:de\\s+)?" + ORD + "|" + ORD + NUM + "\\s+(?:is\\s+)?(?:pending|pendiente)" + NUM + "|(?:number|numero|número)\\s+(?:de\\s+)?" + ORD + "\\s+pendiente|(?:sin|no)\\s+(?:number|numero|número)?\\s*(?:de\\s+)?" + ORD + NUM + ")(?![\\p{L}\\p{N}])[\\s:.\\-]*", "iu");
const SEPARA_NOMBRES = /^(.+?)\s+(?:and|y|e|&)\s+(.+)$/isu;

/** Lo que podría ser el nombre de alguien que no está en la lista: de una a cuatro palabras, solo letras, y que no describen un problema. */
const pareceNombre = (s: string): boolean => /^[\p{L}'.\-]+(?:\s+[\p{L}'.\-]+){0,3}$/u.test(s) && !pista(s);
const conMayuscula = (s: string): boolean => s.split(/\s+/).every((p) => /^\p{Lu}/u.test(p) || /^(?:de|del|la|las|los)$/i.test(p));

/**
 * Lo que dice el mensaje, o null si no se entiende como reporte (no trae orden, ni «pendiente», ni a nadie conocido). «gente» son
 * los que puedo reportar: hace falta para saber dónde terminan los nombres y dónde empieza lo que pasó.
 */
export function leeReporte(texto: string, gente: readonly { nombre: string }[]): ReporteLeido | null {
  const m = EMPIEZA.exec(texto);
  if (!m) return null;
  const conocido = (s: string) => personasQue(s, gente).length > 0;
  let orden: string | null = null, pendiente = false;
  const trozos = texto.slice(m[0].length).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  /** Quita la orden del principio de un trozo. «entero»: solo si no lleva nada más. */
  const tomaOrden = (i: number, entero: boolean): boolean => {
    const s = trozos[i], p = PENDIENTE.exec(s), o = p ? null : ORDEN.exec(s), x = p ?? o;
    if (!x || (entero && x[0].length < s.length)) return false;
    if (p) pendiente = true; else orden = o![2].toUpperCase();
    const resto = s.slice(x[0].length).trim();
    if (resto) trozos[i] = resto; else trozos.splice(i, 1);
    return true;
  };
  if (trozos.length) tomaOrden(0, false);

  const personas: string[] = [];
  const pon = (s: string) => { const n = s.replace(/^@/, "").trim(); if (n && !personas.some((y) => plano(y) === plano(n))) personas.push(n); };
  let desde = 0, cola: string | null = null;
  /** El último trozo que es entero de gente conocida: lo de antes también son nombres, aunque no se conozcan. */
  const soloConocidos = (s: string) => s.split(/\s+(?:and|y|e|&)\s+/iu).every((x) => conocido(x.replace(/^@/, "")));
  const ultimo = trozos.reduce((u, s, i) => (soloConocidos(s) ? i : u), -1);
  for (; desde < trozos.length && cola === null; desde++) {
    // La orden puede venir después de los nombres.
    if (!orden && !pendiente && tomaOrden(desde, true)) { desde--; continue; }
    let resto: string | null = trozos[desde];
    const esElUltimo = desde === trozos.length - 1;
    while (resto !== null) {
      const par: RegExpExecArray | null = SEPARA_NOMBRES.exec(resto), s: string = (par ? par[1] : resto).replace(/^@/, "").trim(), sigue: string | null = par ? par[2] : null;
      if (conocido(s)) { pon(s); resto = sigue; continue; }
      const palabras = s.split(/\s+/);
      // «Fulana no metió la orden», sin coma: el nombre es lo más largo que se conoce, y lo demás es lo que pasó.
      let k = Math.min(palabras.length - 1, 4);
      while (k > 0 && !conocido(palabras.slice(0, k).join(" "))) k--;
      const despues = palabras.slice(k).join(" ");
      if (k > 0 && (palabras.length - k >= 3 || pista(despues))) { pon(palabras.slice(0, k).join(" ")); cola = resto.replace(/^@/, "").trim().slice(palabras.slice(0, k).join(" ").length).trim(); if (!cola) cola = resto; break; }
      const nombreSuelto = pareceNombre(s) && (desde < ultimo || (personas.length === 0 && !esElUltimo) || (!esElUltimo && (palabras.length === 1 || conMayuscula(s))));
      if (nombreSuelto) { pon(s); resto = sigue; continue; }
      cola = resto;
      break;
    }
  }
  if (!orden && !pendiente && !personas.some(conocido)) return null;
  const queda = [...(cola === null ? [] : [cola]), ...trozos.slice(desde)];
  if (!orden && !pendiente) { const i = queda.findIndex((s) => PENDIENTE.exec(s)?.[0].length === s.length || ORDEN.exec(s)?.[0].length === s.length); if (i >= 0) { const s = queda[i]; if (PENDIENTE.test(s)) pendiente = true; else orden = ORDEN.exec(s)![2].toUpperCase(); queda.splice(i, 1); } }
  return { orden, pendiente, personas: personas.slice(0, PERSONAS_POR_REPORTE), texto: queda.join(", ").slice(0, LARGO_DEL_TEXTO) };
}

/** La orden que se llama EXACTAMENTE así (su factura, su PO o su código). null: ninguna, o más de una; se elige en la tarjeta. */
export function ordenExacta(escrita: string, encontradas: readonly OrdenBreve[]): OrdenBreve | null {
  const pela = (s: string | null) => (s ?? "").toLowerCase().replace(/^po\s+/, "").replace(/[#\s]/g, "");
  const q = pela(escrita), son = encontradas.filter((o) => pela(o.numero) === q || pela(o.codigo) === q);
  return q && son.length === 1 ? son[0] : null;
}

/** Del mensaje a la tarjeta: cada nombre con su persona si es de UNA sola, y el tipo sugerido. */
export function datosDelReporte(l: ReporteLeido, gente: readonly PersonaReportable[], orden: OrdenBreve | null): DatosDeReporte {
  const personas: DatosDeReporte["personas"] = [];
  for (const escrito of l.personas) {
    const son = personasQue(escrito, gente), id = son.length === 1 ? son[0].id : null;
    if (id === null || !personas.some((p) => p.id === id)) personas.push({ escrito: escrito.slice(0, 80), id });
  }
  return { tipo: sugiereTipo(l.texto), texto: l.texto, pendiente: l.pendiente, orden_id: orden?.id ?? null, orden_texto: orden || l.pendiente ? null : l.orden, personas };
}

export type Falta = "orden" | "personas" | "elegir" | "texto";
/** Lo que falta para poder guardar; la base exige lo mismo. */
export function loQueFalta(r: Pick<DatosDeReporte, "texto" | "pendiente" | "orden_id"> & { personas: readonly { id: string | null }[] }): Falta[] {
  return [
    ...(!r.pendiente && !r.orden_id ? ["orden" as const] : []), ...(!r.personas.length ? ["personas" as const] : []),
    ...(r.personas.some((p) => !p.id) ? ["elegir" as const] : []), ...(!r.texto.trim() ? ["texto" as const] : []),
  ];
}
export const datosDe = (r: Reporte): DatosDeReporte => ({
  tipo: r.tipo, texto: r.texto, pendiente: r.pendiente, orden_id: r.orden_id, orden_texto: r.orden_id ? null : r.orden_texto, personas: r.personas.map((p) => ({ escrito: p.escrito, id: p.id })),
});

/** «orden ZZ812», escrito en el hilo de un reporte pendiente: el número, o null si es una respuesta cualquiera. */
export function leeLigar(texto: string): string | null {
  const m = ORDEN.exec(texto.trim());
  return m && m[1] && m[0].length === texto.trim().length ? m[2].toUpperCase() : null;
}

// ---- Las consultas --------------------------------------------------------------------------------------------------
/** Días incluidos los dos, AAAA-MM-DD. */
export interface Periodo { es: "hoy" | "ayer" | "semana" | "semana-pasada" | "mes" | "mes-pasado" | "año" | "dias"; desde: string; hasta: string; /** Solo con «dias». */ n?: number }
export type ConsultaDeReportes = { es: "pendientes"; nombre: string | null } | { es: "lista"; nombre: string | null; periodo: Periodo };
export const DIAS_SIN_DECIR = 90;

const lunesDe = (dia: string): string => shiftDateISO(dia, -((new Date(dia + "T12:00:00Z").getUTCDay() + 6) % 7));
const PERIODOS: readonly [RegExp, (hoy: string, m: RegExpExecArray) => Periodo][] = [
  [/\b(today|hoy)$/, (h) => ({ es: "hoy", desde: h, hasta: h })],
  [/\b(yesterday|ayer)$/, (h) => ({ es: "ayer", desde: shiftDateISO(h, -1), hasta: shiftDateISO(h, -1) })],
  [/\b(this week|esta semana)$/, (h) => ({ es: "semana", desde: lunesDe(h), hasta: h })],
  [/\b(last week|(la )?semana pasada)$/, (h) => ({ es: "semana-pasada", desde: shiftDateISO(lunesDe(h), -7), hasta: shiftDateISO(lunesDe(h), -1) })],
  [/\b(this month|este mes)$/, (h) => ({ es: "mes", desde: h.slice(0, 8) + "01", hasta: h })],
  [/\b(last month|(el )?mes pasado)$/, (h) => { const fin = shiftDateISO(h.slice(0, 8) + "01", -1); return { es: "mes-pasado", desde: fin.slice(0, 8) + "01", hasta: fin }; }],
  [/\b(this year|este ano)$/, (h) => ({ es: "año", desde: h.slice(0, 5) + "01-01", hasta: h })],
  [/\b(?:last|(?:los )?ultimos) (\d{1,3}) (?:days|dias)$/, (h, m) => { const n = Math.max(1, Number(m[1])); return { es: "dias", n, desde: shiftDateISO(h, 1 - n), hasta: h }; }],
];
/** «reports Filomena this month», «reportes pendientes». null: no es una consulta. */
export function leeConsulta(texto: string, hoy: string): ConsultaDeReportes | null {
  const limpio = texto.trim();
  if (/[\r\n]/.test(limpio) || !/^(?:reports|reportes)(?![\p{L}\p{N}])/iu.test(limpio)) return null;
  // plano() quita tildes sin cambiar cuántas letras hay en NFC: el nombre se corta del original por su sitio.
  const original = limpio.normalize("NFC").replace(/^\p{L}+[\s:,]*/u, "").replace(/[?!.\s]+$/, "").replace(/\s+/g, " ");
  let s = plano(original), periodo: Periodo | null = null;
  for (const [r, f] of PERIODOS) { const m = r.exec(s); if (m) { periodo = f(hoy, m); s = s.slice(0, m.index).trim(); break; } }
  const nombreDe = (desde: number) => original.slice(desde, s.length).trim().replace(/\s+(?:from|for|of|de|del|en|in)$/i, "").trim() || null;
  const entrada = (t: string) => /^(?:(?:for|of|about|from|de|del|sobre|para)(?:\s+|$))?/.exec(t)![0].length;
  const p = /^(?:pending|pendientes?|sin orden)(?:\s+|$)/.exec(s);
  if (p) return { es: "pendientes", nombre: nombreDe(p[0].length + entrada(s.slice(p[0].length))) };
  return { es: "lista", nombre: nombreDe(entrada(s)), periodo: periodo ?? { es: "dias", n: DIAS_SIN_DECIR, desde: shiftDateISO(hoy, 1 - DIAS_SIN_DECIR), hasta: hoy } };
}
/** Cuándo empieza un día en Texas, con su horario de verano. */
export const empiezaElDia = (dia: string): string => { const v = new Date(dia + "T05:00:00Z"); return (isoInTZ(v) === dia ? v : new Date(dia + "T06:00:00Z")).toISOString(); };

export type RespuestaDeReportes = { es: "nadie"; nombre: string } | { es: "lista"; renglones: RenglonDeReporte[]; /** Los que cuentan: sin los anulados. */ total: number; /** De quién, si se pidió por nombre. */ quienes: string[] };
/** Quién es ese nombre se busca entre los que puedo reportar y los que ya tienen reportes (alguien que se fue). */
export function contesta(c: ConsultaDeReportes, filas: readonly RenglonDeReporte[], gente: readonly PersonaReportable[]): RespuestaDeReportes {
  const lista = (renglones: RenglonDeReporte[], quienes: string[] = []): RespuestaDeReportes => ({ es: "lista", renglones, total: renglones.filter((r) => !r.anulado_en).length, quienes });
  if (!c.nombre) return lista([...filas]);
  const todos = new Map<string, { id: string; nombre: string }>();
  for (const f of filas) if (f.empleado_id) todos.set(f.empleado_id, { id: f.empleado_id, nombre: f.empleado });
  for (const g of gente) todos.set(g.id, g);
  const son = personasQue(c.nombre, [...todos.values()]);
  return son.length ? lista(filas.filter((f) => son.some((p) => p.id === f.empleado_id)), son.map((p) => p.nombre)) : { es: "nadie", nombre: c.nombre };
}

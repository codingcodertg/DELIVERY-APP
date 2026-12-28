import {
  ARCHIVOS_POR_MENSAJE, LARGO_MAXIMO_DE_MENSAJE, LARGO_MAXIMO_DE_REACCION, MAXIMO_EN_UN_GRUPO, NOMBRE_DE_CANAL, NOMBRE_DEL_CHAT,
  TAMANO_MAXIMO_DE_ARCHIVO, TIPOS_DE_ARCHIVO, urlDeConversacion,
  type AccionDeConversacion, type AccionDeMensaje, type AdjuntoPorEnviar, type CambiosDeCanal, type Envio, type TipoDeConversacion,
} from "./contrato";
import { LARGO_DEL_NOMBRE_DE_ARCHIVO } from "./archivos";
import { validaRegistros } from "./registros";

/**
 * iFloor Chat · las reglas puras del servidor: qué entrada se acepta y qué dice el aviso del teléfono. Sin red ni base.
 * Lo que aquí se rechaza ahorra un viaje; la base repite sus propias comprobaciones y es la que manda.
 */

// ---------------------------------------------------------------------------------------------------------------------
// La entrada de las tres rutas
// ---------------------------------------------------------------------------------------------------------------------

/** Tope de personas en una lista (menciones, miembros). Muy por encima de lo que se usa; acota el cuerpo. */
export const MAXIMO_EN_UNA_LISTA = 200;
const LARGO_DE_TEXTO_CORTO = 250;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** El carácter nulo: Postgres no lo guarda en un texto. */
const NULO = String.fromCharCode(0);

type Objeto = Record<string, unknown>;
const esObjeto = (x: unknown): x is Objeto => typeof x === "object" && x !== null && !Array.isArray(x);
const esId = (x: unknown): x is string => typeof x === "string" && UUID.test(x);
const esLista = (x: unknown, maximo = MAXIMO_EN_UNA_LISTA): x is string[] => Array.isArray(x) && x.length <= maximo && x.every(esId);
const esListaOpcional = (x: unknown): x is string[] | undefined => x === undefined || esLista(x);
const esTextoCorto = (x: unknown): x is string | null => x === null || (typeof x === "string" && [...x].length <= LARGO_DE_TEXTO_CORTO && !x.includes(NULO));

/** El texto como lo cuenta la base: saltos de línea normales, sin blancos alrededor, y por caracteres (un emoji es uno). */
function leeCuerpo(x: unknown, puedeIrVacio = false): string | null {
  if (typeof x !== "string" || x.length > LARGO_MAXIMO_DE_MENSAJE * 4) return null;
  const s = x.replace(/\r\n/g, "\n").trim();
  return (s || puedeIrVacio) && [...s].length <= LARGO_MAXIMO_DE_MENSAJE && !s.includes(NULO) ? s : null;
}
function leeNombreDeCanal(x: unknown): string | null {
  const s = typeof x === "string" ? x.trim().toLowerCase() : "";
  return NOMBRE_DE_CANAL.test(s) ? s : null;
}

const DIBUJO = "\\p{Extended_Pictographic}\\u{FE0F}?\\p{Emoji_Modifier}?[\\u{E0020}-\\u{E007F}]*";
/** UN emoji: un dibujo (o varios unidos), una bandera, o una tecla. Una letra o una cifra sola no lo es. */
const EMOJI = new RegExp(`^(?:${DIBUJO}(?:\\u{200D}${DIBUJO})*|\\p{Regional_Indicator}{2}|[0-9#*]\\u{FE0F}?\\u{20E3})$`, "u");
const esEmoji = (x: unknown): x is string =>
  typeof x === "string" && x.length <= LARGO_MAXIMO_DE_REACCION * 2 && [...x].length <= LARGO_MAXIMO_DE_REACCION && EMOJI.test(x);

const NOMBRE_EN_EL_ALMACEN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[a-z0-9]{1,8}$/; // la misma forma que exige la 443
const LADO_MAXIMO_POSIBLE = 99_999;
const esMedida = (x: unknown): x is number | null | undefined =>
  x === undefined || x === null || (Number.isSafeInteger(x) && (x as number) >= 1 && (x as number) <= LADO_MAXIMO_POSIBLE);

/** Un archivo ya subido, y a la carpeta de ESTA conversación: <conversacion_id>/<uuid>.<ext>. */
function leeAdjunto(x: unknown, conversacionId: string): AdjuntoPorEnviar | null {
  if (!esObjeto(x)) return null;
  const { ruta, nombre, tipo, tamano, ancho, alto } = x, carpeta = conversacionId + "/";
  if (!esMedida(ancho) || !esMedida(alto)) return null;
  if (typeof ruta !== "string" || !ruta.startsWith(carpeta) || !NOMBRE_EN_EL_ALMACEN.test(ruta.slice(carpeta.length))) return null;
  if (typeof nombre !== "string" || !nombre.trim() || [...nombre].length > LARGO_DEL_NOMBRE_DE_ARCHIVO || nombre.includes(NULO)) return null;
  if (typeof tipo !== "string" || !TIPOS_DE_ARCHIVO.includes(tipo)) return null;
  if (typeof tamano !== "number" || !Number.isSafeInteger(tamano) || tamano < 1 || tamano > TAMANO_MAXIMO_DE_ARCHIVO) return null;
  return { ruta, nombre, tipo, tamano, ...(ancho ? { ancho } : {}), ...(alto ? { alto } : {}) };
}
function leeAdjuntos(x: unknown, conversacionId: string): AdjuntoPorEnviar[] | null {
  if (x === undefined) return [];
  if (!Array.isArray(x) || x.length > ARCHIVOS_POR_MENSAJE) return null;
  const lista: AdjuntoPorEnviar[] = [];
  for (const y of x) {
    const a = leeAdjunto(y, conversacionId);
    if (!a || lista.some((b) => b.ruta === a.ruta)) return null; // el mismo archivo dos veces tampoco
    lista.push(a);
  }
  return lista;
}

// Cada validador recibe lo que llegó y devuelve el valor armado solo con las claves que se conocen, o null.

export function leeEnvio(x: unknown): Envio | null {
  if (!esObjeto(x) || !esId(x.conversacion_id) || !esId(x.id) || !esListaOpcional(x.menciones)) return null;
  const { hilo_de = null, tambien_al_canal = false } = x;
  if ((hilo_de !== null && !esId(hilo_de)) || typeof tambien_al_canal !== "boolean" || (tambien_al_canal && !hilo_de)) return null;
  const adjuntos = leeAdjuntos(x.adjuntos, x.conversacion_id);
  const registros = validaRegistros(x.registros);
  if (!adjuntos || !registros) return null;
  // Fase 3: las dos marcas de `meta` (meta.ts). Con otra forma se rechaza el envío entero, como todo lo demás.
  const { formato = false, reenviado_de = null } = x;
  if (typeof formato !== "boolean" || (reenviado_de !== null && !esId(reenviado_de))) return null;
  const cuerpo = leeCuerpo(x.cuerpo, adjuntos.length > 0);
  // Lo de la parte 2 solo aparece si viene: un envío de la parte 1 sale de aquí exactamente como antes.
  return cuerpo === null ? null : {
    conversacion_id: x.conversacion_id, id: x.id, cuerpo, ...(x.menciones ? { menciones: x.menciones } : {}),
    ...(hilo_de ? { hilo_de } : {}), ...(tambien_al_canal ? { tambien_al_canal } : {}), ...(adjuntos.length ? { adjuntos } : {}),
    ...(registros.length ? { registros } : {}),
    ...(formato ? { formato } : {}), ...(reenviado_de ? { reenviado_de: reenviado_de.toLowerCase() } : {}),
  };
}

export function leeAccionDeMensaje(x: unknown): AccionDeMensaje | null {
  if (!esObjeto(x) || !esId(x.id)) return null;
  if (x.accion === "borrar") return { accion: "borrar", id: x.id };
  if (x.accion === "reaccionar") return esEmoji(x.emoji) ? { accion: "reaccionar", id: x.id, emoji: x.emoji } : null;
  if (x.accion === "fijar") return typeof x.fijar === "boolean" ? { accion: "fijar", id: x.id, fijar: x.fijar } : null;
  if (x.accion !== "editar" || !esListaOpcional(x.menciones)) return null;
  const cuerpo = leeCuerpo(x.cuerpo);
  return cuerpo === null ? null : { accion: "editar", id: x.id, cuerpo, ...(x.menciones ? { menciones: x.menciones } : {}) };
}

function leeCambios(x: unknown): CambiosDeCanal | null {
  if (!esObjeto(x)) return null;
  const c: CambiosDeCanal = {};
  if (x.nombre !== undefined) {
    const nombre = leeNombreDeCanal(x.nombre);
    if (nombre === null) return null;
    c.nombre = nombre;
  }
  for (const k of ["tema", "descripcion"] as const) {
    const v = x[k];
    if (v === undefined) continue;
    if (!esTextoCorto(v)) return null;
    c[k] = v;
  }
  for (const k of ["privado", "solo_admin_publica", "archivado"] as const) {
    const v = x[k];
    if (v === undefined) continue;
    if (typeof v !== "boolean") return null;
    c[k] = v;
  }
  return Object.keys(c).length ? c : null;
}

export function leeAccionDeConversacion(x: unknown): AccionDeConversacion | null {
  if (!esObjeto(x)) return null;
  if (x.accion === "abrir_directo") {
    return esLista(x.otros, MAXIMO_EN_UN_GRUPO - 1) && x.otros.length ? { accion: "abrir_directo", otros: x.otros } : null;
  }
  if (x.accion === "crear_canal") {
    const nombre = leeNombreDeCanal(x.nombre), descripcion = x.descripcion ?? null;
    if (nombre === null || typeof x.privado !== "boolean" || !esTextoCorto(descripcion) || !esListaOpcional(x.miembros)) return null;
    return { accion: "crear_canal", nombre, privado: x.privado, descripcion, miembros: x.miembros ?? [] };
  }
  const conversacion_id = x.conversacion_id;
  if (!esId(conversacion_id)) return null;
  switch (x.accion) {
    case "editar_canal": {
      const cambios = leeCambios(x.cambios);
      return cambios && { accion: "editar_canal", conversacion_id, cambios };
    }
    case "miembros":
      return esListaOpcional(x.agregar) && esListaOpcional(x.quitar)
        ? { accion: "miembros", conversacion_id, agregar: x.agregar ?? [], quitar: x.quitar ?? [] } : null;
    case "unirse": return { accion: "unirse", conversacion_id };
    case "salir": return { accion: "salir", conversacion_id };
    default: return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// El aviso al teléfono
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Qué se lee en la pantalla bloqueada. «neutro»: que hay un mensaje, sin decir de quién ni qué dice. «texto»: el autor y
 * el principio del mensaje. En «texto» desde el 2026-12-27, porque lo pidió el dueño. A un aparato que Security no
 * conoce le llega `neutro`, y a uno revocado, nada (`avisos-web/estado-de-dispositivos.ts`).
 */
export type DetalleDelAviso = "neutro" | "texto";
export const DETALLE_DEL_AVISO: DetalleDelAviso = "texto";
export const LARGO_DEL_AVISO = 140;

export interface DatosDelTexto {
  conversacion_id: string;
  mensaje_id: string;
  tipo: TipoDeConversacion;
  /** El nombre del canal; en un directo, null. */
  nombre: string | null;
  /** Solo un «false» claro es público: si no se sabe, se trata como privado. */
  privado: boolean | null | undefined;
  /** El idioma de quien lo recibe. */
  es: boolean;
  /** Solo con «texto». Si faltan, el aviso sale neutro. */
  autor?: string;
  cuerpo?: string;
}

function visible(d: DatosDelTexto, detalle: DetalleDelAviso): { title: string; body: string } {
  const canal = d.tipo === "canal" && d.nombre ? "#" + d.nombre : null;
  if (detalle === "texto" && d.autor && d.cuerpo != null) {
    // Sin texto solo pueden ser archivos: lo demás siempre lleva su frase.
    const letras = [...(d.cuerpo.replace(/\s+/g, " ").trim() || (d.es ? "Envió un archivo" : "Sent a file"))];
    return {
      title: d.autor + (canal ? " · " + canal : ""),
      body: letras.length > LARGO_DEL_AVISO ? letras.slice(0, LARGO_DEL_AVISO - 1).join("").trimEnd() + "…" : letras.join(""),
    };
  }
  if (canal && d.privado === false) return { title: canal, body: d.es ? "Mensaje nuevo" : "New message" };
  return { title: NOMBRE_DEL_CHAT, body: d.es ? `Mensaje nuevo en ${NOMBRE_DEL_CHAT}` : `New message in ${NOMBRE_DEL_CHAT}` };
}

/** Lo que se le pasa a `enviaAPersona`. `url`, `tag` y `data` llevan solo ids. */
export function textoDelAviso(d: DatosDelTexto, detalle: DetalleDelAviso = DETALLE_DEL_AVISO) {
  return {
    ...visible(d, detalle),
    ...(detalle === "texto" ? { neutro: visible(d, "neutro") } : {}),
    url: urlDeConversacion(d.conversacion_id, d.mensaje_id),
    tag: "chat:" + d.conversacion_id,
    data: { kind: "chat", c: d.conversacion_id, m: d.mensaje_id },
  };
}

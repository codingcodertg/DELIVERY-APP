import {
  RUTA_DEL_CHAT,
  type Acceso, type CodigoDeError, type ConversacionParaAdmin, type FilaDeResumen, type MensajeParaAdmin, type Persona, type TipoDeConversacion,
} from "./contrato";

/**
 * iFloor Chat · por dónde se entra (parte 1). Lo que decide si la burbuja y el hub enseñan el chat nuevo, y las reglas de
 * Ajustes y de la vista de administrador. Puro: solo depende del contrato, para probarlo sin navegador ni base.
 *
 * La regla de fondo: con la 441 sin aplicar, o con sus interruptores como nacen, todo contesta lo mismo que antes de existir.
 * Y si no se sabe, no se enseña nada: el chat de antes solo sale cuando consta que toca.
 */

type T = (en: string, es: string) => string;

const norm = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

// ---- La burbuja -----------------------------------------------------------------------------------------------------

/**
 * Qué enseña la burbuja:
 * - `siempre`: el chat de antes, tal cual. SOLO si la base dice que la función no existe (la 441 sin aplicar) o si contesta
 *   bien que el nuevo no le toca a esta persona.
 * - `ensayo`: el de antes, más la fila para probar el nuevo.
 * - `rapida`: las conversaciones del chat nuevo.
 * - `cerrada`: el nuevo ya es el de todos, pero esta sesión no puede usarlo (dentro de «Cambiar usuario», o de baja). Ni el
 *   chat de antes: sería dejar leer y escribir los directos de esa persona, justo lo que se cierra (el dueño, 2026-12-26).
 * - `sin-saber`: cualquier otra cosa (sin red, sesión rechazada, otro error, una respuesta con otra forma). No se enseña ni
 *   se pide ningún mensaje: si un fallo devolviera el chat de antes, bastaría con cortar la llamada para saltarse `cerrada`.
 */
export type ModoDeLaEntrada = "siempre" | "ensayo" | "rapida" | "cerrada" | "sin-saber";

/** Los códigos con los que la base dice «esa función no existe». */
const FUNCION_AUSENTE: readonly unknown[] = ["PGRST202", "42883"];
const DATOS_DEL_ACCESO = ["puedo", "aviso_aceptado", "para_todos", "soy_admin", "vista_admin"] as const satisfies readonly (keyof Acceso)[];

/** `respuesta`: lo que devolvió `rpc("chat_mi_acceso")`, sin interpretar; `null` si la llamada ni terminó. */
export function modoDeLaEntrada(respuesta: { data: unknown; error: unknown } | null): ModoDeLaEntrada {
  if (!respuesta) return "sin-saber";
  if (respuesta.error) return FUNCION_AUSENTE.includes((respuesta.error as { code?: unknown }).code) ? "siempre" : "sin-saber";
  const { data } = respuesta;
  const fila = (Array.isArray(data) ? (data.length === 1 ? data[0] : null) : data) as Acceso | null | undefined;
  if (!fila || DATOS_DEL_ACCESO.some((k) => typeof fila[k] !== "boolean")) return "sin-saber";
  if (fila.para_todos) return fila.puedo ? "rapida" : "cerrada";
  return fila.puedo ? "ensayo" : "siempre";
}

/**
 * El modo, sabiendo además si esta sesión está dentro de otra persona. Ahí el chat está cerrado del todo, también el de siempre
 * (el dueño, 2026-12-26): `cerrada`, conteste la base lo que conteste y aunque aún no haya contestado. Mientras no se sepa si
 * está dentro (`false`), el modo de siempre: a quien está en su cuenta no se le retrasa ni se le cambia nada.
 */
export const modoEnEstaSesion = (modo: ModoDeLaEntrada | null, dentroDeOtra: boolean): ModoDeLaEntrada | null => (dentroDeOtra ? "cerrada" : modo);

/** ¿Está en la pantalla del chat (o en Ajustes, o en la vista de administrador)? Ahí no van la burbuja ni su panel. */
export function enElChat(pathname: string | null | undefined): boolean {
  const p = pathname ?? "";
  return p === RUTA_DEL_CHAT || p.startsWith(RUTA_DEL_CHAT + "/");
}

/** El número de una conversación, el mismo que pinta la barra del chat: en un directo, lo que falta por leer; en un canal, las menciones. */
export function contadorDeFila(f: FilaDeResumen): number {
  if (f.archivado) return 0;
  // Silenciada: solo cuentan las menciones, como en la barra del chat.
  return f.tipo === "canal" || f.silenciado ? f.menciones : f.sin_leer;
}

export const sinLeerDelChat = (filas: readonly FilaDeResumen[]): number => filas.reduce((n, f) => n + contadorDeFila(f), 0);

/** Las que salen en la entrada rápida: con mensajes, de la más reciente a la más vieja; una oculta solo si tiene algo nuevo. */
export function recientesDelChat(filas: readonly FilaDeResumen[], cuantas = 12): FilaDeResumen[] {
  return filas
    .filter((f) => !f.archivado && f.ultimo_en !== null && (!f.oculto || contadorDeFila(f) > 0))
    .sort((a, b) => Date.parse(b.ultimo_en!) - Date.parse(a.ultimo_en!))
    .slice(0, cuantas);
}

/**
 * El canal, por su nombre; un directo, por sus personas (sin mí). Quien ya no está en la lista se dice, no se esconde.
 * `nombres: null` = la lista de personas aún no llegó.
 */
export function nombreDeConversacion(
  c: { tipo: TipoDeConversacion; nombre: string | null; miembros: string[] | null }, yo: string | null, nombres: ReadonlyMap<string, string> | null, t: T,
): string {
  if (c.tipo === "canal") return "# " + (c.nombre ?? t("channel", "canal"));
  const otros = (c.miembros ?? []).filter((id) => id !== yo).map((id) => (nombres === null ? "…" : nombres.get(id)) ?? t("Someone who left", "Alguien que ya no está"));
  return otros.join(", ") || t("Direct message", "Mensaje directo");
}

// ---- El hub, en el servidor -----------------------------------------------------------------------------------------

/** ¿Se le enseña la tarjeta? Una llamada a `chat_mi_acceso` con su sesión. Sin la función, o con cualquier fallo: no. */
export async function tieneElChat(cliente: { rpc: (funcion: string) => PromiseLike<{ data: unknown; error: unknown }> }): Promise<boolean> {
  try {
    const { data, error } = await cliente.rpc("chat_mi_acceso");
    if (error) return false;
    const fila = (Array.isArray(data) ? data[0] : data) as Partial<Acceso> | null | undefined;
    return fila?.puedo === true;
  } catch {
    return false;
  }
}

// ---- Ajustes --------------------------------------------------------------------------------------------------------

export const conPersona = (lista: readonly string[], id: string): string[] => [...new Set([...lista, id])];
export const sinPersona = (lista: readonly string[], id: string): string[] => [...new Set(lista)].filter((x) => x !== id);
/** ¿Son las mismas personas (o roles), en el orden que sea? */
export function mismaLista(a: readonly string[], b: readonly string[]): boolean {
  const x = new Set(a), y = new Set(b);
  return x.size === y.size && [...x].every((v) => y.has(v));
}

/** A quién se puede añadir al ensayo: quien coincide por nombre y todavía no está. Sin búsqueda, nadie. */
export function paraElEnsayo<P extends Pick<Persona, "id" | "full_name">>(personas: readonly P[], lista: readonly string[], busqueda: string, cuantas = 8): P[] {
  const q = norm(busqueda);
  if (!q) return [];
  const ya = new Set(lista);
  return personas.filter((p) => !ya.has(p.id) && norm(p.full_name).includes(q))
    .sort((a, b) => norm(a.full_name).localeCompare(norm(b.full_name))).slice(0, cuantas);
}

/** ¿Se puede tocar el interruptor general? Apagar, siempre; encender, solo si consta que el chat de antes ya queda cerrado en sesiones ajenas. */
export const puedeCambiarElGeneral = (activo: boolean, listo: boolean | null): boolean => activo || listo === true;

/** Los días que se guardan los borrados: entero de 0 a 3650 (los límites de la base); `null` si no vale. */
export function diasValidos(texto: string): number | null {
  const s = texto.trim();
  if (!/^\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n <= 3650 ? n : null;
}

// ---- La vista de administrador --------------------------------------------------------------------------------------

/** Las conversaciones que coinciden por canal o por persona, de la más reciente a la más vieja (sin mensajes, al final). */
export function filtraConversaciones(cs: readonly ConversacionParaAdmin[], busqueda: string, nombres: ReadonlyMap<string, string>): ConversacionParaAdmin[] {
  const q = norm(busqueda).replace(/^#\s*/, "");
  const cuando = (c: ConversacionParaAdmin) => (c.ultimo_en ? Date.parse(c.ultimo_en) : 0);
  return cs
    .filter((c) => !q || norm(c.nombre).includes(q) || (c.miembros ?? []).some((id) => norm(nombres.get(id)).includes(q)))
    .sort((a, b) => cuando(b) - cuando(a));
}

/** Junta páginas: cada mensaje una vez, del más viejo al más nuevo (la base los da al revés). */
export function juntaMensajes(a: readonly MensajeParaAdmin[], b: readonly MensajeParaAdmin[]): MensajeParaAdmin[] {
  return [...new Map([...a, ...b].map((m) => [m.id, m])).values()].sort((x, y) => x.seq - y.seq);
}

// ---- Texto ----------------------------------------------------------------------------------------------------------

export type Trozo = { texto: string; enlace?: string };

/** Parte un mensaje en texto y direcciones http(s), para pintarlo con nodos de texto. Nada más se convierte en enlace. */
export function trozosDeTexto(cuerpo: string): Trozo[] {
  const out: Trozo[] = [];
  let desde = 0;
  for (const m of cuerpo.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const url = m[0].replace(/[.,;:!?)\]}]+$/, "");
    let enlace: string;
    try { enlace = new URL(url).href; } catch { continue; }
    if (m.index > desde) out.push({ texto: cuerpo.slice(desde, m.index) });
    out.push({ texto: url, enlace });
    desde = m.index + url.length;
  }
  if (desde < cuerpo.length) out.push({ texto: cuerpo.slice(desde) });
  return out;
}

/** Un fallo, dicho a la persona. */
export function errorEnPalabras(e: unknown, t: T): string {
  const codigo = (e as { codigo?: CodigoDeError } | null)?.codigo;
  switch (codigo) {
    case "sin-permiso": return t("You don't have permission for this.", "No tienes permiso para esto.");
    case "no-disponible": return t("The chat isn't available for this account.", "El chat no está disponible para esta cuenta.");
    case "no-valido": return t("That value isn't valid.", "Ese valor no es válido.");
    case "sin-conexion": return t("No connection. Try again.", "Sin conexión. Inténtalo otra vez.");
    default: return t("Something went wrong. Try again.", "Algo falló. Inténtalo otra vez.");
  }
}

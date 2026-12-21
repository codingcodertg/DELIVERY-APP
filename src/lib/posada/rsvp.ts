/**
 * Validación del RSVP de la Posada 2026 (POST /api/posada/rsvp). Pura, para probarla sin servidor.
 * El formulario manda `{ nombre, asistencia: "si" | "no", hp }`; `hp` es el honeypot (un bot lo llena).
 */
export const NOMBRE_MAX = 120;

/**
 * La fiesta es el martes 22 de diciembre de 2026, 7–9 PM en Pharr. Las confirmaciones cierran al acabar ese día en hora
 * de Texas (medianoche del 22 al 23, CST = 06:00 UTC del 23).
 */
export const CIERRE_DEL_RSVP = new Date("2026-12-23T06:00:00Z");
export const rsvpCerrado = (ahora: Date): boolean => ahora.getTime() >= CIERRE_DEL_RSVP.getTime();

/**
 * Topes contados en la propia tabla, así no dependen del limitador (que deja pasar si falla).
 *  - `porIp`: el único límite que nota la gente. Holgado: los empleados de una tienda comparten la conexión.
 *  - `avisoRecientes`: muchas seguidas entre todos; SOLO se anota en el registro. Rechazar por el total dejaría que una
 *    sola persona cerrara la lista a los demás.
 *  - `techo`: tope de almacenamiento, muy por encima de los invitados posibles.
 */
export const TOPES_DEL_RSVP = { porIp: 100, avisoRecientes: 120, techo: 5000, ventanaMs: 10 * 60 * 1000 } as const;

/** `null` = cabe. «muchos»: demasiadas desde la misma conexión. «lleno»: el techo de almacenamiento. */
export function topeAlcanzado(c: { total: number; deEstaIp: number }): "lleno" | "muchos" | null {
  if (c.deEstaIp >= TOPES_DEL_RSVP.porIp) return "muchos";
  return c.total >= TOPES_DEL_RSVP.techo ? "lleno" : null;
}

/** El mismo nombre escrito distinto (mayúsculas, acentos, espacios) da la misma clave. */
export const claveDeNombre = (nombre: string): string =>
  nombre.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Patrón de `ilike` que encuentra ese nombre con o sin acentos (cada letra que puede llevarlo y cada signo raro, «_»).
 * Trae de más a propósito: quien decide es `claveDeNombre`.
 */
export const patronDeNombre = (nombre: string): string => claveDeNombre(nombre).replace(/[^bdfghj-mp-tv-z0-9 ]/gu, "_");

/**
 * ¿Es la misma respuesta otra vez? Se compara con la ÚLTIMA de ese nombre (`filas`, de la más nueva a la más vieja). Si
 * cambió, no: se guarda otra fila y la anterior se conserva, porque cualquiera puede escribir el nombre de otro.
 */
export function esRepetida(filas: readonly { nombre: string; asistencia: string }[], nombre: string, asistencia: Asistencia): boolean {
  const clave = claveDeNombre(nombre);
  return filas.find((f) => claveDeNombre(f.nombre) === clave)?.asistencia === asistencia;
}

export type Asistencia = "si" | "no";
export type RsvpValidado =
  | { ok: true; nombre: string; asistencia: Asistencia }
  | { ok: true; bot: true }
  | { ok: false; error: "nombre" | "asistencia" | "formato" };

export function validaRsvp(cuerpo: unknown): RsvpValidado {
  if (!cuerpo || typeof cuerpo !== "object" || Array.isArray(cuerpo)) return { ok: false, error: "formato" };
  const c = cuerpo as Record<string, unknown>;
  // Honeypot: se le contesta como si todo fuera bien, para que no aprenda, y no se guarda nada.
  if (typeof c.hp === "string" && c.hp.trim() !== "") return { ok: true, bot: true };
  if (typeof c.nombre !== "string") return { ok: false, error: "nombre" };
  // Caracteres de control y espacios seguidos fuera.
  const nombre = c.nombre.normalize("NFC").replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
  if (nombre.length < 2 || nombre.length > NOMBRE_MAX) return { ok: false, error: "nombre" };
  if (c.asistencia !== "si" && c.asistencia !== "no") return { ok: false, error: "asistencia" };
  return { ok: true, nombre, asistencia: c.asistencia };
}

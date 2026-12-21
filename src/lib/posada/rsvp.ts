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
 * Topes contados en la propia tabla, así no dependen del limitador (que deja pasar si falla). Holgados: los empleados de
 * una tienda comparten IP, y la compañía entera cabe varias veces en `total`.
 */
export const TOPES_DEL_RSVP = { total: 400, porIp: 100, recientes: 120, ventanaMs: 10 * 60 * 1000 } as const;

/** `null` = cabe. «lleno»: el tope de la lista. «muchos»: demasiadas seguidas o desde el mismo sitio. */
export function topeAlcanzado(c: { total: number; recientes: number; deEstaIp: number }): "lleno" | "muchos" | null {
  if (c.total >= TOPES_DEL_RSVP.total) return "lleno";
  if (c.recientes >= TOPES_DEL_RSVP.recientes || c.deEstaIp >= TOPES_DEL_RSVP.porIp) return "muchos";
  return null;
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
  const nombre = c.nombre.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
  if (nombre.length < 2 || nombre.length > NOMBRE_MAX) return { ok: false, error: "nombre" };
  if (c.asistencia !== "si" && c.asistencia !== "no") return { ok: false, error: "asistencia" };
  return { ok: true, nombre, asistencia: c.asistencia };
}

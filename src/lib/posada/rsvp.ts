/**
 * Validación del RSVP de la Posada 2026 (POST /api/posada/rsvp). Pura, para probarla sin servidor.
 * El formulario manda `{ nombre, asistencia: "si" | "no", hp }`; `hp` es el honeypot (un bot lo llena).
 */
export const NOMBRE_MAX = 120;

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

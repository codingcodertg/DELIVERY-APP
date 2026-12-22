import { falloDeRegla, mensajeDeRegla } from "@/lib/contrasena-regla";
import { mensajeDeContrasena, type CodigoContrasena, type MotivoDebil } from "@/lib/profile-password";

/**
 * «Poner contraseña nueva» a otra persona: lo que se decide sin red, para la ruta `/api/reset-password` y para la
 * pantalla (`components/ContrasenaNueva.tsx`).
 *
 * El dueño (2026-12-22): «cuando hago reset password me tira un generic password larguisimo, dejame a mi poner el
 * passwrod neuvo ya que es itnerno y ellos lo pueden cambiar despues». Así que el admin puede escribirla; en blanco se
 * genera sola, como hasta ahora.
 */

type Traductor = (en: string, es: string) => string;

/**
 * Lo escrito en el campo. Los espacios de los extremos se quitan, igual que en `/api/invite` (un espacio pegado al
 * copiar no se ve, y la persona no entraría); en blanco = `null`, que se genere. La pantalla dice las dos cosas.
 */
export function contrasenaEscrita(texto: string): { escrita: string | null; fallo: "corta" | null } {
  const escrita = texto.trim();
  if (!escrita) return { escrita: null, fallo: null };
  return { escrita, fallo: falloDeRegla(escrita) };
}

/** Lo que pasó al guardar. De una contraseña escrita solo se sabe que se puso: su valor no viaja de vuelta. */
export type ResultadoDeContrasena =
  | { ok: true; password: string }
  | { ok: true; escrita: true }
  | { ok: false; codigo?: CodigoContrasena; motivos?: MotivoDebil[]; error?: string };

/** La respuesta de `/api/reset-password`, leída igual por las dos pantallas. */
export function leeRespuestaDeContrasena(httpOk: boolean, datos: unknown): ResultadoDeContrasena {
  const d = (datos ?? {}) as { ok?: boolean; password?: unknown; typed?: unknown; codigo?: CodigoContrasena; motivos?: MotivoDebil[]; error?: string };
  if (httpOk && typeof d.password === "string" && d.password) return { ok: true, password: d.password };
  if (httpOk && d.typed === true) return { ok: true, escrita: true };
  return { ok: false, codigo: d.codigo, motivos: d.motivos, error: d.error };
}

/** Por qué no se guardó. Con código, traducido; sin él, lo que dijo el servidor (permiso, demasiados intentos…). */
export function mensajeDeRechazo(r: { codigo?: CodigoContrasena; motivos?: MotivoDebil[]; error?: string }, t: Traductor): string {
  if (r.codigo === "corta") return mensajeDeRegla("corta", t);
  if (r.codigo) return `${mensajeDeContrasena(r.codigo, t, r.motivos ?? [])} ${t("Try another one.", "Prueba con otra.")}`;
  return r.error || mensajeDeContrasena("no_guardada", t);
}

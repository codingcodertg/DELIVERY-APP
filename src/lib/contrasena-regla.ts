/**
 * La regla de contraseña del hub, en un sitio que puede leer tanto el servidor como la pantalla (sin red, sin
 * `node:crypto`). Desde el 2026-12-11 la regla es solo mínimo 8 caracteres (el dueño: «está complicando todo»);
 * no se piden letras, números ni símbolos. Aquí se dice lo que la app comprueba antes de mandar; lo que Supabase
 * rechace después (si su política de Auth sigue más estricta) se traduce en `profile-password.ts`.
 */

/** Mínimo de caracteres. */
export const MIN_CONTRASENA = 8;

export type FalloDeRegla = "corta";

/** El primer incumplimiento de la regla, o `null` si la contraseña la cumple. */
export function falloDeRegla(pw: string): FalloDeRegla | null {
  if (pw.length < MIN_CONTRASENA) return "corta";
  return null;
}

/** El texto de la regla, en los dos idiomas. Se enseña siempre, antes de escribir. */
export function reglaTexto(t: (en: string, es: string) => string): string {
  return t(`At least ${MIN_CONTRASENA} characters.`, `Al menos ${MIN_CONTRASENA} caracteres.`);
}

/** Lo que falta, en los dos idiomas. */
export function mensajeDeRegla(_fallo: FalloDeRegla, t: (en: string, es: string) => string): string {
  return t(`Use at least ${MIN_CONTRASENA} characters.`, `Usa al menos ${MIN_CONTRASENA} caracteres.`);
}

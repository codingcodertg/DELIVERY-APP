/**
 * Intentos fallidos de entrar (D-1269, migración 378). Roberto, 3 dic: Brian probó una y otra vez con la contraseña mal;
 * «si alguien intenta entrar muchas veces y no se acuerda de la contraseña, bloquea el dispositivo, tipo contacta a un
 * admin».
 *
 * La decisión de la ruta /api/auth/sign-in, como función pura con todo lo de fuera inyectado (la base y Supabase Auth),
 * para poder probarla sin red. Reglas:
 *
 *  · Tres contadores en 15 minutos: 5 fallos por dispositivo, 10 por cuenta, 30 por IP. El que se pase queda bloqueado
 *    hasta que un admin lo desbloquee (cambiar el id del dispositivo no libra: siguen la cuenta y la IP).
 *  · Un admin nunca queda bloqueado para siempre, pero ve EXACTAMENTE la misma respuesta que cualquiera (no se puede
 *    sondear qué cuentas son admin): su «demasiados intentos» vence solo, y con la contraseña buena entra aunque el
 *    dispositivo o la IP estén bloqueados (`try_anyway`). Lo decide la base, no el navegador.
 *  · Solo cuenta un «contraseña o usuario incorrectos» de verdad. Un 429, un 5xx o un corte de red no cuentan.
 *  · FAIL-OPEN, como el limitador (D-1070 / 282): si la base no contesta (la 378 sin aplicar, un corte), se entra como
 *    antes. Un fallo del contador no puede dejar a la empresa sin entrar a las 7am.
 */

export const MAX_INTENTOS = 5;
export const MAX_POR_CUENTA = 10;
export const MAX_POR_IP = 30;
export const VENTANA_SEG = 15 * 60;

/** Lo que devuelve `security_login_gate`. null = no se pudo preguntar (fail-open). */
export interface Puerta { blocked: boolean; try_anyway?: boolean | null }
/** Lo que devuelve `security_login_record`. null = no se pudo anotar. */
export interface Anotacion { blocked: boolean; remaining?: number | null }

export interface SesionNueva { access_token: string; refresh_token: string }
/** Lo que contesta Supabase Auth a `signInWithPassword`, reducido a lo que importa aquí. */
export interface RespuestaDeAuth {
  session: SesionNueva | null;
  error: { status?: number; code?: string; message?: string } | null;
}

export type ResultadoDeEntrada =
  | { kind: "ok"; session: SesionNueva }
  | { kind: "wrong"; remaining: number | null }
  | { kind: "blocked" }
  | { kind: "busy"; message: string }
  | { kind: "other"; message: string };

export interface Dependencias {
  puerta: () => Promise<Puerta | null>;
  entrar: () => Promise<RespuestaDeAuth>;
  anota: (ok: boolean) => Promise<Anotacion | null>;
}

/** ¿Es un «usuario o contraseña incorrectos» de verdad? El código de Supabase manda; el texto, para versiones viejas. */
export function esCredencialMala(e: RespuestaDeAuth["error"]): boolean {
  if (!e) return false;
  if (e.code) return e.code === "invalid_credentials";
  return e.status === 400 && /invalid login credentials/i.test(e.message ?? "");
}

/** ¿Es un fallo pasajero (límite de Supabase, servidor, red)? Esos no cuentan como intento. */
export function esPasajero(e: RespuestaDeAuth["error"]): boolean {
  if (!e) return false;
  if (e.status === 429 || e.code === "over_request_rate_limit") return true;
  return e.status === undefined || e.status === 0 || e.status >= 500;
}

export async function decideEntrada(d: Dependencias): Promise<ResultadoDeEntrada> {
  let puerta: Puerta | null = null;
  try { puerta = await d.puerta(); } catch { puerta = null; }
  // Bloqueado y sin «inténtalo igual» → ni se prueba la contraseña.
  if (puerta?.blocked && !puerta.try_anyway) return { kind: "blocked" };

  const r = await d.entrar();
  if (r.session && !r.error) {
    try { await d.anota(true); } catch { /* fail-open: ya entró */ }
    return { kind: "ok", session: r.session };
  }
  if (esCredencialMala(r.error)) {
    let a: Anotacion | null = null;
    try { a = await d.anota(false); } catch { a = null; }
    // Con «inténtalo igual» y la contraseña mal, la misma respuesta que a cualquiera en un dispositivo bloqueado.
    if (a?.blocked || puerta?.blocked) return { kind: "blocked" };
    return { kind: "wrong", remaining: a && typeof a.remaining === "number" ? a.remaining : null };
  }
  if (esPasajero(r.error)) return { kind: "busy", message: r.error?.message ?? "" };
  return { kind: "other", message: r.error?.message ?? "" };
}

/** El aviso de cuántos intentos quedan: solo cuando quedan pocos, para no asustar al primer error. */
export function quedanPocos(remaining: number | null): boolean {
  return remaining !== null && remaining > 0 && remaining <= 2;
}

/** El estado HTTP de cada resultado, uno por caso (la pantalla de login lo lee). */
export function estadoHttp(r: ResultadoDeEntrada): number {
  switch (r.kind) {
    case "ok": return 200;
    case "wrong": return 401;
    case "blocked": return 423;
    case "busy": return 503;
    default: return 400;
  }
}

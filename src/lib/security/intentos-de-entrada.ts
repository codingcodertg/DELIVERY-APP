/**
 * Intentos fallidos de entrar (D-1271, migración 384). Roberto, 3 dic: Brian probó una y otra vez con la contraseña mal;
 * «si alguien intenta entrar muchas veces y no se acuerda de la contraseña, bloquea el dispositivo, tipo contacta a un
 * admin».
 *
 * La decisión de la ruta /api/auth/sign-in, como función pura con todo lo de fuera inyectado (la base y Supabase Auth),
 * para poder probarla sin red. Reglas:
 *
 *  · 5 fallos en 15 minutos desde un dispositivo lo bloquean hasta que un admin lo desbloquee (nunca el de un admin).
 *  · 10 contra una cuenta o 30 desde una IP abren una espera que vence sola (15, 30, 60 min… tope 4 h). Durante ella la
 *    contraseña solo vale desde un dispositivo de confianza para esa cuenta (`try_anyway`); desde otro, bloqueado.
 *  · Todos los bloqueos se ven igual (423) y tardan lo mismo: Supabase se llama siempre y, sin `try_anyway`, se ignora.
 *  · Solo cuenta un «contraseña o usuario incorrectos» de verdad. Un 429, un 5xx o un corte de red no cuentan.
 *  · FAIL-OPEN, como el limitador (D-1070 / 282): si la base no contesta (la 384 sin aplicar, un corte), se entra como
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

/** `anota` devuelve null si falta la migración (fail-open) y LANZA si la base falló de verdad (fail-closed). */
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
  // La llamada a Supabase se hace SIEMPRE, también con el dispositivo bloqueado: así un bloqueo duro y uno blando tardan
  // lo mismo y no se distinguen por el tiempo de respuesta.
  const r = await d.entrar();
  if (puerta?.blocked && !puerta.try_anyway) return { kind: "blocked" };
  if (r.session && !r.error) {
    // Anotar falla CERRADO: si la base no pudo apuntar el intento (y no es que falte la migración, eso es null), no se
    // entrega la sesión. Un error genérico, igual para todos.
    try { await d.anota(true); } catch { return { kind: "busy", message: "" }; }
    return { kind: "ok", session: r.session };
  }
  if (esCredencialMala(r.error)) {
    let a: Anotacion | null = null;
    try { a = await d.anota(false); } catch { return puerta?.blocked ? { kind: "blocked" } : { kind: "busy", message: "" }; }
    // Con «inténtalo igual» y la contraseña mal, la misma respuesta que a cualquiera en un dispositivo bloqueado.
    if (a?.blocked || puerta?.blocked) return { kind: "blocked" };
    return { kind: "wrong", remaining: a && typeof a.remaining === "number" ? a.remaining : null };
  }
  if (puerta?.blocked) return { kind: "blocked" }; // con bloqueo, cualquier otro fallo se ve igual: 423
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

/**
 * D-1271: la IP del usuario que se reenvía a Supabase Auth en `Sb-Forwarded-For`, para que su límite por IP de entrar
 * cuente por persona y no por la IP del servidor (toda la empresa). Solo una IPv4 o IPv6 bien formada; lo demás → null
 * (y no se manda la cabecera).
 */
export function ipParaReenviar(ip: string | null | undefined): string | null {
  const s = (ip ?? "").trim();
  if (!s || s.length > 45) return null;
  const v4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
  if (v4.test(s)) return s;
  if (/^[0-9a-fA-F:.]+$/.test(s) && s.includes(":") && (s.match(/::/g)?.length ?? 0) <= 1) {
    const partes = s.split(":");
    if (partes.length >= 3 && partes.length <= 8 && partes.every((p) => p === "" || /^[0-9a-fA-F]{1,4}$/.test(p) || v4.test(p))) return s;
  }
  return null;
}

/** La llave para el cliente que prueba la contraseña: la secreta nueva (`sb_secret_…`, la única con la que Supabase
 *  acepta `Sb-Forwarded-For`) si está puesta; si no, la anónima de siempre, sin reenviar IP. */
export function llaveDeEntrada(secreta: string | undefined, anon: string): { key: string; reenvia: boolean } {
  return secreta && secreta.startsWith("sb_secret_") ? { key: secreta, reenvia: true } : { key: anon, reenvia: false };
}

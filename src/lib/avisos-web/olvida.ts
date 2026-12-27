import { clockinRestHeaders } from "@/lib/clockin/rest";

/**
 * Lo que se borra cuando una sesión termina, por el camino que sea (2026-12-26): quien ya no está dentro no sigue
 * recibiendo avisos en este navegador.
 *
 * Con `fetch` a secas y sin `server-only` porque también lo usa el middleware (el cierre de las 20:00), que corre en el
 * Edge. Y sin el corte del modo enseñanza, a propósito: salir en plena práctica es salir de verdad.
 */

/** El id de la fila de ESTE navegador, en una cookie que solo lee el servidor. Es lo único que hace falta para borrarla. */
export const COOKIE_DEL_DISPOSITIVO = "rtg_avisos_web_id";
/** El token de la app de Android de ESTE teléfono, por lo mismo: las salidas pasan por el servidor, que si no no sabría cuál es. */
export const COOKIE_DE_LA_APP = "rtg_avisos_app";
export const AJUSTES_DE_LA_COOKIE = {
  httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: 400 * 86400,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Firebase no promete qué letras usa: basta con que sea de una pieza. En el filtro va siempre codificado. */
const TOKEN_DE_APP = /^[\x21-\x7e]{32,1024}$/;
/** Lo que puede ser un token de Firebase, o null. */
export const tokenDeApp = (t: unknown): string | null => (typeof t === "string" && TOKEN_DE_APP.test(t) ? t : null);
/** Lo que se espera a la base: la salida no se queda colgada por esto. */
const LIMITE_MS = 1500;

async function borraFilas(filtro: string, tabla: "push_subscriptions" | "device_tokens" = "push_subscriptions"): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) return false;
  try {
    const r = await fetch(`${url}/rest/v1/${tabla}?${filtro}`, {
      method: "DELETE", headers: tabla === "push_subscriptions" ? clockinRestHeaders(llave, { Prefer: "return=minimal" }) : { apikey: llave, Authorization: `Bearer ${llave}`, Prefer: "return=minimal" }, cache: "no-store", signal: AbortSignal.timeout(LIMITE_MS),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/** Borra la fila de este dispositivo. `true` también si no había ninguna. Nunca lanza. */
export async function olvidaEsteDispositivo(id: string | null | undefined): Promise<boolean> {
  return !id || !UUID.test(id) ? true : borraFilas(`id=eq.${id}`);
}

/** Borra ESE token de la app de Android, y ninguno más. `true` también si no estaba. Nunca lanza. */
export async function olvidaTokenDeApp(token: string | null | undefined): Promise<boolean> {
  const t = tokenDeApp(token);
  return !t ? true : borraFilas(`token=eq.${encodeURIComponent(t)}`, "device_tokens");
}

/**
 * Todos los aparatos de una persona, navegadores y app de Android: solo cuando se cierran TODAS sus sesiones. Quien llama
 * ya comprobó que puede. La app vuelve a registrar su token al entrar de nuevo (`PushRegistrar`). Al cerrar sesión en un
 * solo equipo se borra solo el de ese teléfono (`olvidaEsteNavegador`).
 */
export async function olvidaTodosLosDe(userId: string): Promise<boolean> {
  if (!UUID.test(userId)) return false;
  const [web, app] = await Promise.all([borraFilas(`employee_id=eq.${userId}`), borraFilas(`user_id=eq.${userId}`, "device_tokens")]);
  return web && app;
}

/**
 * LA función de las salidas: borra lo que nombran las cookies de este equipo (la suscripción del navegador y, en la app de
 * Android, el token del teléfono) y quita cada cookie. Vale con `cookies()` de Next y con
 * las de una petición y su respuesta (middleware). Si la base no contesta, la cookie se queda, para reintentarlo desde
 * `/login` (`ponAlDia`). Nunca lanza: nadie se queda dentro por esto.
 */
export async function olvidaEsteNavegador(
  galletas: { get: (n: string) => { value: string } | undefined },
  quita: { delete: (n: string) => unknown },
): Promise<boolean> {
  const id = galletas.get(COOKIE_DEL_DISPOSITIVO)?.value;
  const token = tokenDeApp(galletas.get(COOKIE_DE_LA_APP)?.value);
  // A la vez: la salida espera como mucho `LIMITE_MS`, no el doble.
  const [web, app] = await Promise.all([olvidaEsteDispositivo(id), olvidaTokenDeApp(token)]);
  if (web && id && UUID.test(id)) quita.delete(COOKIE_DEL_DISPOSITIVO);
  if (app && token) quita.delete(COOKIE_DE_LA_APP);
  return web && app;
}

/**
 * ¿La cuenta está apagada (dada de baja, D-251)? Se mira en cada envío: aunque quedara una fila, a quien ya no trabaja
 * aquí no le llega nada. Si Auth no contesta vale «no»: la baja ya borró sus filas, y un fallo de un momento no puede
 * callar los avisos de todos.
 */
export async function cuentaApagada(userId: string): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) return false;
  try {
    const r = await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      headers: { apikey: llave, Authorization: `Bearer ${llave}` }, cache: "no-store", signal: AbortSignal.timeout(LIMITE_MS),
    });
    const hasta = r.ok ? ((await r.json()) as { banned_until?: string | null }).banned_until : null;
    return !!hasta && Date.parse(hasta) > Date.now();
  } catch {
    return false;
  }
}

import "server-only";
import { createClient } from "@supabase/supabase-js";

/**
 * Cliente de servicio CRUDO, SIN el wrapper de modo enseñanza (a diferencia de `createAdminClient`). El limitador NO
 * puede depender de la cookie de demo que el cliente controla: si pasara por ese wrapper, cualquiera podría poner la
 * cookie y apagar el limitador (p. ej. para martillar «olvidé mi contraseña»). Su contabilidad siempre llega a la base.
 */
function clienteDelLimitador() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY (server env var).");
  return createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

/**
 * Limitador de peticiones por IP, respaldado en Postgres (RPC `check_rate_limit`, migración 282). Para las rutas `/api`
 * que gastan dinero (SMS, llamadas, geocodificación, mapas…) o son sensibles (olvidé mi contraseña, invitar, borrar).
 *
 * FAIL-OPEN a propósito: si la base falla, la migración 282 no está aplicada, o el modo enseñanza corta la escritura,
 * DEJA PASAR. Un corte del limitador no puede tumbar el app ni el login a las 7am; se registra en el log del servidor.
 *
 * El login en sí (`supabase.auth.signInWithPassword`) va del navegador DIRECTO a Supabase Auth, que ya lo limita de su
 * lado; no se puede interceptar aquí, así que no se cubre desde la app.
 */

/**
 * La IP del cliente. D-1070: la que pone Vercel y el cliente no puede falsear (`x-vercel-forwarded-for`, luego
 * `x-real-ip`); el PRIMER salto de `x-forwarded-for` lo escribe el cliente, así que cambiándolo se saltaba cualquier
 * límite. Si solo hay x-forwarded-for, se toma el ÚLTIMO salto (el que añadió el proxy).
 */
export function ipDe(req: Request): string {
  const vercel = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercel) return conexionDe(vercel);
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return conexionDe(real);
  const xff = req.headers.get("x-forwarded-for");
  const ultimo = xff?.split(",").map((x) => x.trim()).filter(Boolean).pop();
  return ultimo ? conexionDe(ultimo) : "ip-desconocida";
}

/**
 * Lo que cuenta como UNA conexión. Una IPv4, ella misma. Una IPv6, su /64: es lo que se le da a una red entera, igual que una
 * tienda comparte su IPv4. Una IPv4 escrita como IPv6 (`::ffff:1.2.3.4`) es la IPv4. Lo que no se entienda se deja como viene.
 */
function conexionDe(ip: string): string {
  const v6 = ip.replace(/^\[|\](:\d+)?$|%.*$/g, "").toLowerCase();
  if (!v6.includes(":")) return ip;
  const v4 = /^(?:0*:)*:?(?:0*:)*ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
  if (v4) return v4[1];
  const [antes, despues, ...mas] = v6.split("::").map((lado) => (lado ? lado.split(":") : []));
  const faltan = 8 - antes.length - (despues?.length ?? 0);
  if (mas.length || (despues ? faltan < 1 : faltan !== 0)) return ip;
  const grupos = [...antes, ...Array<string>(faltan).fill("0"), ...(despues ?? [])];
  if (!grupos.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;
  return grupos.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":") + "::/64";
}

export interface OpcionesLimite {
  /** Etiqueta de la ruta (p. ej. "notify"); se combina con la IP para el cubo. */
  clave: string;
  /** Máximo de peticiones permitidas por ventana. */
  max: number;
  /** Tamaño de la ventana, en segundos. */
  ventanaSeg: number;
  /**
   * Id del usuario que llama. Si se pasa, el cubo es POR USUARIO y no por IP: quien cambia de red no se libra del
   * límite, y dos personas detrás de la misma IP no se gastan el cupo la una a la otra.
   */
  usuario?: string;
}

/**
 * ¿Esta petición pasa el límite? `{ ok: true }` si cabe (o si el limitador no pudo medir: fail-open); `{ ok: false,
 * reset }` cuando se pasó, con el epoch (segundos) en que se reinicia la ventana.
 */
export async function limita(req: Request, opts: OpcionesLimite): Promise<{ ok: true } | { ok: false; reset: number }> {
  const bucket = opts.usuario ? `${opts.clave}:u:${opts.usuario}` : `${opts.clave}:${ipDe(req)}`;
  try {
    const admin = clienteDelLimitador();
    const { data, error } = await admin.rpc("check_rate_limit", {
      p_bucket: bucket,
      p_max: opts.max,
      p_window_seconds: opts.ventanaSeg,
    });
    if (error) {
      console.error("[rate-limit] no se pudo medir, se deja pasar:", error.code ?? error.message);
      return { ok: true };
    }
    const r = data as { allowed?: boolean; reset?: number } | null;
    if (r && r.allowed === false) {
      const reset = Number(r.reset);
      return { ok: false, reset: Number.isFinite(reset) ? reset : Math.floor(Date.now() / 1000) + opts.ventanaSeg };
    }
    return { ok: true };
  } catch (e) {
    console.error("[rate-limit] excepción, se deja pasar:", (e as Error).message);
    return { ok: true };
  }
}

/** Respuesta 429 estándar, con `Retry-After` en segundos. `reset` es el epoch (segundos) en que se libera. */
export function respuesta429(reset: number): Response {
  const segundos = Math.max(1, Math.ceil(reset - Date.now() / 1000));
  return new Response(JSON.stringify({ error: "Too many requests", retryAfter: segundos }), {
    status: 429,
    headers: { "content-type": "application/json", "Retry-After": String(segundos) },
  });
}

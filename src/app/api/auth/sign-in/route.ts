import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { ipDe, limita, respuesta429 } from "@/lib/rate-limit";
import { CABECERA_DISPOSITIVO, dispositivoDeLaPeticion } from "@/lib/security/reglas";
import { COOKIE_CONFIANZA, conFicha, esDeConfianza, fichasDe } from "@/lib/security/confianza";
import { MAX_INTENTOS, MAX_POR_CUENTA, MAX_POR_IP, VENTANA_SEG, decideEntrada, ipParaReenviar, llaveDeEntrada, estadoHttp, type Anotacion, type Puerta, type ResultadoDeEntrada } from "@/lib/security/intentos-de-entrada";

/**
 * Entrar con contraseña, desde el SERVIDOR (D-1271). Antes el navegador iba directo a Supabase Auth y la app no veía
 * los fallos; ahora pasa por aquí para que el bloqueo por intentos fallidos se cumpla en el servidor, no solo en la
 * pantalla: se pregunta a la base si el dispositivo está bloqueado, se prueba la contraseña y se anota el resultado.
 *
 * La contabilidad va con un cliente de servicio CRUDO (como el limitador): el de `createAdminClient` pasa por el modo
 * enseñanza, cuya cookie pone el cliente, y con ella cualquiera se libraría de que le contaran los fallos.
 *
 * La sesión vuelve en el cuerpo y el navegador la guarda con `setSession`: el resto del app sigue viendo una sesión
 * nacida en el navegador, como antes.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/** El demo (sin base): un contador en memoria del proceso, solo para ver la pantalla. Ninguna contraseña vale. */
const demo = (globalThis as unknown as { __intentosDemo?: Map<string, number> }).__intentosDemo ??= new Map<string, number>();

function servicio() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createSupabaseClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

function responde(r: ResultadoDeEntrada) {
  const status = estadoHttp(r);
  return NextResponse.json(r, { status });
}

export async function POST(req: Request) {
  // Respaldo por IP para quien borra la cookie una y otra vez: generoso, porque detrás de una IP de tienda entra mucha gente.
  const lim = await limita(req, { clave: "signin", max: 60, ventanaSeg: VENTANA_SEG });
  if (!lim.ok) return respuesta429(lim.reset);

  let body: { identifier?: unknown; password?: unknown } = {};
  try { body = await req.json(); } catch { /* cuerpo roto = campos vacíos */ }
  const identifier = typeof body.identifier === "string" ? body.identifier.trim().toLowerCase().slice(0, 200) : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!identifier || !password) return NextResponse.json({ kind: "other", message: "Missing email or password" }, { status: 400 });

  const ip = ipDe(req);
  const disp = dispositivoDeLaPeticion({ cabecera: req.headers.get(CABECERA_DISPOSITIVO), cookie: req.headers.get("cookie") });
  const dispositivo = disp?.id ?? null;
  const llaveDemo = dispositivo ?? `ip:${ip}`; // solo para el contador del demo
  const ua = req.headers.get("user-agent") ?? "";

  if (LOCAL_MODE) {
    const n = demo.get(llaveDemo) ?? 0;
    if (n >= MAX_INTENTOS) return responde({ kind: "blocked" });
    demo.set(llaveDemo, n + 1);
    return responde(n + 1 >= MAX_INTENTOS ? { kind: "blocked" } : { kind: "wrong", remaining: MAX_INTENTOS - n - 1 });
  }

  const adm = servicio();
  // D-1271: dispositivo de confianza = ficha firmada por el servidor para este dispositivo y esta cuenta.
  const secreto = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const fichas = fichasDe(req.headers.get("cookie"));
  const confiable = esDeConfianza(secreto, dispositivo, identifier, fichas);
  // La IP real del usuario hacia Supabase Auth (Sb-Forwarded-For), para que su límite por IP no lo comparta toda la empresa
  // detrás de la IP del servidor. Supabase solo la acepta con una llave secreta nueva (sb_secret_…, SUPABASE_SECRET_KEY) y con
  // «IP Address Forwarding» encendido en Authentication > Rate Limits. Sin la llave, se entra como antes con la anónima.
  const llave = llaveDeEntrada(process.env.SUPABASE_SECRET_KEY, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  const ipReal = llave.reenvia ? ipParaReenviar(ip) : null;
  const anon = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, llave.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(ipReal ? { global: { headers: { "sb-forwarded-for": ipReal } } } : {}),
  });

  let puertaVista: Puerta | null = null;
  let pase: number | null = null;
  const r = await decideEntrada({
    puerta: async () => {
      if (!adm) return null;
      const { data, error } = await adm.rpc("security_login_gate", { p_device: dispositivo, p_ip: ip, p_identifier: identifier, p_trusted: confiable, p_window_seconds: VENTANA_SEG });
      if (error) { console.error("[sign-in] puerta sin contestar, se deja pasar:", error.code ?? error.message); return null; }
      puertaVista = data as Puerta;
      return puertaVista;
    },
    entrar: async () => {
      try {
        // El pase de un solo uso para el gancho de Supabase Auth (384): sin él, el gancho trataría este intento como una
        // llamada directa y lo contaría dos veces. Si falla, el gancho falla abierto igual.
        // bypass: la ruta deja probar la contraseña aunque la cuenta esté en espera (dispositivo de confianza). Si no, el
        // gancho sigue rechazando durante la espera aunque haya pase: un pase robado por una llamada directa no abre nada.
        if (adm) pase = await adm.rpc("security_login_pass", { p_identifier: identifier, p_bypass: !!(puertaVista?.blocked && puertaVista.try_anyway) })
          .then(({ data }) => (typeof data === "number" ? data : null), () => null);
        const { data, error } = await anon.auth.signInWithPassword({ email: identifier, password });
        return {
          session: data.session ? { access_token: data.session.access_token, refresh_token: data.session.refresh_token } : null,
          error: error ? { status: error.status, code: (error as { code?: string }).code, message: error.message } : null,
        };
      } catch (e) {
        return { session: null, error: { message: (e as Error).message } };
      } finally {
        // El pase vive solo lo que dura esta llamada.
        if (adm && pase !== null) await adm.rpc("security_login_pass_clear", { p_id: pase }).then(() => undefined, () => undefined);
      }
    },
    anota: async (ok) => {
      if (!adm) return null;
      const { data, error } = await adm.rpc("security_login_record", { p_device: dispositivo, p_ip: ip, p_identifier: identifier, p_ok: ok, p_user_agent: ua, p_max_device: MAX_INTENTOS, p_max_account: MAX_POR_CUENTA, p_max_ip: MAX_POR_IP, p_window_seconds: VENTANA_SEG, p_trusted: confiable });
      if (error) {
        // Sin la 384 (función inexistente) → fail-open, como el resto. Cualquier otro error → fail-closed (lanza).
        if (error.code === "PGRST202" || error.code === "42883") { console.error("[sign-in] falta la 384, sin contador"); return null; }
        console.error("[sign-in] no se pudo anotar el intento, se niega:", error.code ?? error.message);
        throw new Error("record failed");
      }
      return data as Anotacion;
    },
  });
  const res = responde(r);
  if (r.kind === "ok" && secreto && dispositivo) {
    res.cookies.set(COOKIE_CONFIANZA, conFicha(secreto, dispositivo, identifier, fichas), { httpOnly: true, secure: true, sameSite: "lax", path: "/api/auth", maxAge: 400 * 86400 });
  }
  return res;
}

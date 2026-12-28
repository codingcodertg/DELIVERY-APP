import "server-only";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { requireUser } from "@/lib/api-auth";
import { COOKIE_ENSENANZA, valorDeEnsenanza } from "@/lib/ensenanza-general";
import { sesionDeEntrarComo } from "@/lib/impersonation";
import { COOKIE_RETORNO } from "@/lib/impersonation-cookie";
import { limita, respuesta429 } from "@/lib/rate-limit";
import { borraDelDispositivo, estadoParaAvisos } from "@/lib/avisos-web/servidor";
import { dispositivoDeLaPeticion, tipoPorAgente } from "@/lib/security/reglas";

/**
 * La puerta de las rutas que ponen un aparato a nombre de alguien (`/api/push/web` y `/api/push/app`): sesión, y nunca
 * dentro de «Cambiar usuario» (409: la sesión es la de la OTRA persona) ni en modo enseñanza (403), con un tope por persona.
 */
export async function puertaDeAvisos(req: Request, clave: string) {
  const auth = await requireUser();
  if (!auth.ok) return { ok: false as const, response: auth.response };
  const galletas = await cookies();
  const no = (error: string, status: number) => ({ ok: false as const, response: NextResponse.json({ error }, { status }) });
  const { data: { session } } = await auth.supabase.auth.getSession();
  if (galletas.get(COOKIE_RETORNO)?.value || sesionDeEntrarComo(session?.access_token)) return no("suplantando", 409);
  if (valorDeEnsenanza(galletas.get(COOKIE_ENSENANZA)?.value)) return no("ensenanza", 403);
  const lim = await limita(req, { clave, max: 20, ventanaSeg: 60, usuario: auth.user.id });
  if (!lim.ok) return { ok: false as const, response: respuesta429(lim.reset) };
  return { ok: true as const, user: auth.user, supabase: auth.supabase, galletas };
}

/**
 * El dispositivo que se quiere apuntar, después de `puertaDeAvisos`. Lo que se sostiene: **no queda un registro sin que Security
 * conozca el dispositivo, no lo tenga revocado y sepa que esta persona lo usa**. Por eso se apunta el uso aquí,
 * y no se espera al latido (`/api/security/seen`), y todo lo que no se puede comprobar cierra. Es la primera puerta, no la que
 * protege: si lo revocan un instante después, el envío lo mira otra vez (`tratoDeCada`), y por eso no se deshace lo guardado.
 */
export async function dispositivoQueSeApunta(req: Request, supabase: Extract<Awaited<ReturnType<typeof requireUser>>, { ok: true }>["supabase"], olvidaLoQuePresenta: () => Promise<unknown>) {
  const no = (error: string, status: number) => ({ ok: false as const, response: NextResponse.json({ error }, { status }) });
  const d = dispositivoDeLaPeticion({ cabecera: req.headers.get("x-rtg-device"), cookie: req.headers.get("cookie") });
  if (!d) return no("sin-dispositivo", 400);
  const agente = req.headers.get("user-agent") ?? "";
  try {
    const { error } = await supabase.rpc("security_touch_device", { p_device: d.id, p_user_agent: agente, p_kind: d.ligado ? "desktop" : tipoPorAgente(agente) === "phone" ? "phone" : "browser", p_bound: d.ligado });
    if (error) return no("sin-comprobar", 503);
  } catch {
    return no("sin-comprobar", 503);
  }
  const estado = await estadoParaAvisos(d.id);
  if (estado === "vale") return { ok: true as const, id: d.id };
  // Lo que le quedara apuntado, fuera. Si no se puede, no pasa nada: el envío tampoco le manda.
  // Lo que presenta va aparte: una fila de antes no dice en qué dispositivo está.
  if (estado === "revocado") await Promise.all([borraDelDispositivo(d.id, []), olvidaLoQuePresenta()]);
  return estado === "revocado" ? no("revocado", 403) : no("sin-comprobar", 503);
}

import "server-only";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { requireUser } from "@/lib/api-auth";
import { COOKIE_ENSENANZA, valorDeEnsenanza } from "@/lib/ensenanza-general";
import { sesionDeEntrarComo } from "@/lib/impersonation";
import { COOKIE_RETORNO } from "@/lib/impersonation-cookie";
import { limita, respuesta429 } from "@/lib/rate-limit";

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

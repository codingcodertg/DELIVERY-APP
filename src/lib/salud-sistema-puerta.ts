import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { igualesEnTiempoConstante } from "@/lib/comparar-secreto";
import { createClient } from "@/lib/supabase/server";
import { duenoDeLosAvisos } from "@/lib/avisos-diarios";
import { empujaAviso } from "@/lib/push-de-avisos-servidor";
import { avisoDeCampana, type Cambio, type Chequeo, KIND_SALUD_SISTEMA } from "@/lib/salud-sistema";

/** Cabecera con la que el bot de la laptop se identifica. Nunca en la URL (acabaría en los logs). */
export const CABECERA_DEL_BOT = "x-salud-secreto";

/**
 * ¿Es el bot? `x-salud-secreto: <SALUD_BOT_SECRET>`, en tiempo constante. Falla cerrado: sin la variable nadie entra.
 * Es un secreto PROPIO (no CRON_SECRET): el que vive en la laptop solo sirve para leer la salud y pedir el correo.
 */
export function botAutorizado(req: Request): boolean {
  const secreto = process.env.SALUD_BOT_SECRET;
  if (!secreto || secreto.length < 24) return false;
  return igualesEnTiempoConstante(req.headers.get(CABECERA_DEL_BOT) ?? "", secreto);
}

/** ¿Hay un admin con sesión? (para abrir /api/salud-sistema desde el navegador). Nunca lanza. */
export async function adminConSesion(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;
    const { data } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
    return data?.role === "admin";
  } catch { return false; }
}

/** Los avisos de la campana del dueño, uno por cambio, con enlace a la pantalla. Devuelve cuántos quedaron. */
export async function avisaEnCampana(sb: SupabaseClient, cambios: readonly Cambio[], chequeos: readonly Chequeo[]): Promise<number> {
  if (!cambios.length) return 0;
  const dueno = duenoDeLosAvisos();
  const filas = cambios.map((c) => ({
    id: crypto.randomUUID(), user_id: dueno, delivery_id: null, order_no: null, kind: KIND_SALUD_SISTEMA, link: "/security/salud",
    ...avisoDeCampana(c, chequeos.find((x) => x.id === c.id)),
  }));
  try {
    const { error } = await sb.from("notifications").insert(filas).abortSignal(AbortSignal.timeout(4000));
    if (error) return 0;
    for (const f of filas) await empujaAviso(sb as never, f.id).catch(() => null);
    return filas.length;
  } catch { return 0; }
}

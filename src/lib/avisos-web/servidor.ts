import "server-only";
import { createClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { esEndpointDePush } from "@/lib/clockin/endpoint-push";
import { MARCA_ANDROID } from "@/lib/push-de-avisos";
import type { Sub } from "@/lib/web-push-envio";

/**
 * Las suscripciones Web Push de las personas (`clockin.push_subscriptions`), del lado del servidor.
 *
 * Se escriben con la llave de servicio, DESPUÉS de comprobar la sesión, y no con la sesión: la política `push_rw_self`
 * (074) deja a cualquiera, de cualquier rol, escribir las suyas, pero (1) `company_id` es obligatorio y quien no tiene
 * ficha de fichaje no puede leer ninguna empresa, y (2) no deja tocar la fila de otra persona, que es justo lo que hace
 * falta cuando alguien más entra en el mismo dispositivo. El dueño de la fila sale siempre de la sesión, nunca del cuerpo.
 */

/** El id de la fila de ESTE dispositivo, en una cookie que solo lee el servidor: con ella «Cerrar sesión» la borra. */
export const COOKIE_DEL_DISPOSITIVO = "rtg_avisos_web_id";
export const AJUSTES_DE_LA_COOKIE = {
  httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: 400 * 86400,
};

const B64 = /^[A-Za-z0-9_-]+=*$/;
/** Una suscripción de verdad: a un servicio de push conocido y con sus dos claves (65 y 16 bytes en base64url). */
export function suscripcionValida(b: unknown): Sub | null {
  const { endpoint, p256dh, auth } = (b ?? {}) as Record<string, unknown>;
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string") return null;
  if (endpoint.length > 1000 || endpoint.includes("#") || !esEndpointDePush(endpoint)) return null;
  if (!B64.test(p256dh) || !B64.test(auth) || p256dh.length < 86 || p256dh.length > 90 || auth.length < 22 || auth.length > 26) return null;
  return { endpoint, p256dh, auth };
}

/** El navegador de un teléfono Android se guarda marcado: si la persona también tiene la app, ese navegador se calla. */
export function endpointParaGuardar(endpoint: string, userAgent: string | null): string {
  return /\bAndroid\b/.test(userAgent ?? "") ? endpoint + MARCA_ANDROID : endpoint;
}
const susFormas = (endpoint: string) => [endpoint, endpoint + MARCA_ANDROID];

const tabla = () => createAdminClient().schema("clockin").from("push_subscriptions");

/** Guarda la suscripción a nombre de `userId`, aunque antes fuera de otra persona. Devuelve el id de la fila, o null. */
export async function guardaSuscripcion(userId: string, sub: Sub, userAgent: string | null): Promise<string | null> {
  const fichaje = createAdminClient().schema("clockin");
  const [{ data: previa, error }, { data: ficha }, { data: empresas }] = await Promise.all([
    tabla().select("id, employee_id, p256dh, auth").in("endpoint", susFormas(sub.endpoint)).limit(1).maybeSingle(),
    fichaje.from("employee_settings").select("company_id").eq("id", userId).maybeSingle(),
    fichaje.from("companies").select("id").order("created_at").limit(1),
  ]);
  if (error) return null;
  // Pasar un dispositivo de una persona a otra exige sus claves, que solo tiene ese navegador: con el endpoint a secas
  // nadie se queda con los avisos de otro.
  if (previa && previa.employee_id !== userId && (previa.p256dh !== sub.p256dh || previa.auth !== sub.auth)) return null;
  const company_id = (ficha?.company_id as string | null | undefined) ?? (empresas?.[0]?.id as string | undefined);
  if (!company_id) return null;
  const fila = { company_id, employee_id: userId, endpoint: endpointParaGuardar(sub.endpoint, userAgent), p256dh: sub.p256dh, auth: sub.auth };
  const r = previa
    ? await tabla().update(fila).eq("id", previa.id).select("id").maybeSingle()
    : await tabla().upsert(fila, { onConflict: "endpoint" }).select("id").maybeSingle();
  return r.error ? null : ((r.data?.id as string | undefined) ?? null);
}

/** Borra una suscripción de esta persona (la de este dispositivo), o todas las suyas. */
export async function borraSuscripciones(userId: string, cual: { endpoint: string } | "todas"): Promise<boolean> {
  const q = tabla().delete().eq("employee_id", userId);
  const { error } = await (cual === "todas" ? q : q.in("endpoint", susFormas(cual.endpoint)));
  return !error;
}

export async function borraPorId(id: string): Promise<void> {
  await tabla().delete().eq("id", id);
}

/**
 * Al cerrar sesión, este dispositivo deja de recibir avisos, sean de quien sean: dentro de «Cambiar usuario» la fila es
 * del admin, y al salir no queda nadie. Nunca lanza ni retrasa la salida más de dos segundos. Cliente propio, sin el
 * corte del modo enseñanza: salir en plena práctica también tiene que borrarla.
 */
export async function olvidaEsteDispositivo(id: string | null | undefined): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id) || !url || !llave) return;
  let reloj: ReturnType<typeof setTimeout> | undefined;
  try {
    const db = createClient(url, llave, { auth: { autoRefreshToken: false, persistSession: false } });
    await Promise.race([
      db.schema("clockin").from("push_subscriptions").delete().eq("id", id),
      new Promise((bien) => { reloj = setTimeout(bien, 2000); }),
    ]);
  } catch { /* la salida no depende de esto */ } finally { clearTimeout(reloj); }
}

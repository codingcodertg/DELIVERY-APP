import "server-only";
import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { olvidaTodosLosDe } from "@/lib/avisos-web/olvida";
import { COOKIE_ENSENANZA, valorDeEnsenanza } from "@/lib/ensenanza-general";
import { marcaDeLaApp } from "@/lib/avisos-web/estado-de-dispositivos";
import { endpointDePush } from "@/lib/clockin/endpoint-push";
import { MARCA_ANDROID } from "@/lib/push-de-avisos";
import { idDeDispositivoValido } from "@/lib/security/reglas";
import type { Sub } from "@/lib/web-push-envio";

/**
 * Las suscripciones Web Push de las personas (`clockin.push_subscriptions`), del lado del servidor.
 *
 * Se escriben con la llave de servicio, DESPUÉS de comprobar la sesión, y no con la sesión: la política `push_rw_self`
 * (074) deja a cualquiera, de cualquier rol, escribir las suyas, pero (1) `company_id` es obligatorio y quien no tiene
 * ficha de fichaje no puede leer ninguna empresa, y (2) no deja tocar la fila de otra persona, que es justo lo que hace
 * falta cuando alguien más entra en el mismo dispositivo. El dueño de la fila sale siempre de la sesión, nunca del cuerpo.
 *
 * Lo que se borra al terminar una sesión está en `olvida.ts`. Lo de aquí lo corta el modo enseñanza, como todo.
 */

const B64 = /^[A-Za-z0-9_-]+=*$/;
/** Una suscripción de verdad: a un servicio de push conocido (con la dirección normalizada) y con sus dos claves. */
export function suscripcionValida(b: unknown): Sub | null {
  const { endpoint, p256dh, auth } = (b ?? {}) as Record<string, unknown>;
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string") return null;
  const limpio = endpoint.length > 1000 || endpoint.includes("#") ? null : endpointDePush(endpoint);
  if (!limpio) return null;
  if (!B64.test(p256dh) || !B64.test(auth) || p256dh.length < 86 || p256dh.length > 90 || auth.length < 22 || auth.length > 26) return null;
  return { endpoint: limpio, p256dh, auth };
}

/**
 * El endpoint se guarda con un fragmento que no viaja al servicio de push: `#android` o `#web`, y el id del dispositivo
 * de Security. Con lo primero, el navegador de un Android se calla si la persona tiene la app; con lo segundo, revocar
 * un dispositivo borra su suscripción. Todo sin una columna nueva.
 */
export function endpointParaGuardar(endpoint: string, userAgent: string | null, dispositivo?: string | null): string {
  const donde = /\bAndroid\b/.test(userAgent ?? "") ? MARCA_ANDROID : "#web";
  return endpoint + donde + (idDeDispositivoValido(dispositivo) ? "." + dispositivo : "");
}
const sinMarca = (endpoint: string) => endpoint.split("#")[0];
const paraLike = (s: string) => s.replace(/[\\%_]/g, (c) => "\\" + c);

const tabla = () => createAdminClient().schema("clockin").from("push_subscriptions");

/** Pone el token de la app de Android a nombre de `userId`, aunque antes fuera de otra persona (el teléfono cambió de manos). */
export async function guardaTokenDeApp(userId: string, token: string, dispositivo: string): Promise<boolean> {
  const { error } = await createAdminClient().from("device_tokens").upsert(
    { token, user_id: userId, platform: marcaDeLaApp(dispositivo), updated_at: new Date().toISOString() }, { onConflict: "token" },
  );
  if (error) console.error("[avisos-web] no se guardó el teléfono", error.code ?? error.message);
  return !error;
}

/** ¿Puede este dispositivo recibir avisos? Solo «vale» si Security lo conoce y no está revocado. Si no se pudo leer, no se sabe. Nunca lanza. */
export async function estadoParaAvisos(id: string): Promise<"vale" | "revocado" | "no-se-sabe"> {
  try {
    const { data, error } = await createAdminClient().from("security_devices").select("status").eq("id", id).maybeSingle();
    return error || !data ? "no-se-sabe" : data.status === "revoked" ? "revocado" : "vale";
  } catch {
    return "no-se-sabe";
  }
}

/** Guarda la suscripción a nombre de `userId`, aunque antes fuera de otra persona. Devuelve el id de la fila, o null. */
export async function guardaSuscripcion(userId: string, sub: Sub, userAgent: string | null, dispositivo?: string | null): Promise<string | null> {
  const fichaje = createAdminClient().schema("clockin");
  const [{ data: parecidas, error }, { data: ficha }, { data: empresas }] = await Promise.all([
    tabla().select("id, company_id, employee_id, endpoint, p256dh, auth").like("endpoint", paraLike(sub.endpoint) + "%").limit(20),
    fichaje.from("employee_settings").select("company_id").eq("id", userId).maybeSingle(),
    fichaje.from("companies").select("id").order("created_at").limit(1),
  ]);
  if (error) return null;
  const previa = (parecidas ?? []).find((f) => sinMarca(f.endpoint) === sub.endpoint);
  // Pasar un dispositivo de una persona a otra exige sus claves, que solo tiene ese navegador: con el endpoint a secas
  // nadie se queda con los avisos de otro.
  if (previa && previa.employee_id !== userId && (previa.p256dh !== sub.p256dh || previa.auth !== sub.auth)) return null;
  const company_id = (ficha?.company_id as string | null | undefined) ?? (empresas?.[0]?.id as string | undefined);
  if (!company_id) return null;
  const fila = { company_id, employee_id: userId, endpoint: endpointParaGuardar(sub.endpoint, userAgent, dispositivo), p256dh: sub.p256dh, auth: sub.auth };
  // Lo normal al arrancar: ya está igual. No se escribe nada.
  if (previa && (Object.keys(fila) as (keyof typeof fila)[]).every((k) => previa[k] === fila[k])) return previa.id as string;
  const r = previa
    ? await tabla().update(fila).eq("id", previa.id).select("id").maybeSingle()
    : await tabla().upsert(fila, { onConflict: "endpoint" }).select("id").maybeSingle();
  return r.error ? null : ((r.data?.id as string | undefined) ?? null);
}

/** Las de una persona cuando OTRO camino cierra sus sesiones (baja, Security, contraseña nueva). `menos`: la de este navegador. */
export async function borraSuscripciones(userId: string, menos?: string | null): Promise<boolean> {
  try {
    const q = tabla().delete().eq("employee_id", userId);
    const { error } = await (menos ? q.neq("id", menos) : q);
    if (error) console.error("[avisos-web] no se borraron las suscripciones", error.code ?? error.message);
    return !error;
  } catch (e) {
    console.error("[avisos-web] no se borraron las suscripciones", (e as Error).message);
    return false;
  }
}

/**
 * Un admin cerró TODAS las sesiones de otra persona: fuera también sus aparatos, con la app de Android. En modo enseñanza
 * no: ahí la base cortó el cierre, y `device_tokens` es de las tablas que siguen (`TABLAS_QUE_SIGUEN`), se borraría de verdad.
 */
export async function borraSusAparatos(userId: string): Promise<boolean> {
  if (valorDeEnsenanza((await cookies()).get(COOKIE_ENSENANZA)?.value)) return true;
  return olvidaTodosLosDe(userId);
}

/**
 * Las personas que usaron ESE dispositivo, sea lo que sea: su agente lo manda el propio aparato y aquí no decide nada.
 * `null`: no se pudo saber. Para borrar un dispositivo se pregunta ANTES: sus filas de uso se van con él.
 */
export async function personasConLaApp(dispositivo: string): Promise<string[] | null> {
  if (!idDeDispositivoValido(dispositivo)) return null;
  try {
    const admin = createAdminClient();
    const [d, u] = await Promise.all([
      admin.from("security_devices").select("first_user_id, last_user_id").eq("id", dispositivo).maybeSingle(),
      admin.from("security_device_users").select("user_id").eq("device_id", dispositivo),
    ]);
    if (d.error || u.error || !d.data) return null;
    const fila = d.data as { first_user_id: string | null; last_user_id: string | null };
    const ids = [fila.first_user_id, fila.last_user_id, ...((u.data ?? []) as { user_id: string }[]).map((x) => x.user_id)];
    return [...new Set(ids.filter((x): x is string => !!x))];
  } catch {
    return null;
  }
}

/**
 * Limpieza de un dispositivo que el admin revocó o borró en Security: su suscripción web, su registro de la app de Android, y los
 * que no dicen en qué dispositivo están de todas las personas que lo usaron, porque alguno puede ser el suyo. Los teléfonos que
 * siguen valiendo se vuelven a apuntar al abrir la app o volver a ella (`registro.ts`). Que quede una fila no enseña nada: a un
 * revocado no se le manda (`tratoDeCada`). En modo enseñanza no se tocan los tokens, por lo mismo que en `borraSusAparatos`.
 * `false`: algo no se pudo quitar.
 */
export async function borraDelDispositivo(dispositivo: string, personas?: string[] | null): Promise<boolean> {
  if (!idDeDispositivoValido(dispositivo)) return false;
  const web = async () => !(await tabla().delete().like("endpoint", "%#%." + paraLike(dispositivo))).error;
  const app = async () => {
    if (valorDeEnsenanza((await cookies()).get(COOKIE_ENSENANZA)?.value)) return true;
    const tokens = () => createAdminClient().from("device_tokens").delete();
    const quienes = personas === undefined ? await personasConLaApp(dispositivo) : personas;
    const suyo = await tokens().eq("platform", marcaDeLaApp(dispositivo));
    const sinId = quienes?.length ? await tokens().eq("platform", "android").in("user_id", quienes) : null;
    return !suyo.error && !sinId?.error && quienes !== null;
  };
  // Que falle una no deja la otra sin borrar.
  const hechas = await Promise.all([web, app].map((f) => f().catch(() => false)));
  return hechas.every(Boolean);
}

/** La suscripción que presenta un dispositivo revocado. Con sus claves, que solo tiene ese navegador: el endpoint a secas no basta. Nunca lanza. */
export async function borraLaPresentada(sub: Sub): Promise<void> {
  try {
    await tabla().delete().like("endpoint", paraLike(sub.endpoint) + "%").eq("p256dh", sub.p256dh).eq("auth", sub.auth);
  } catch { /* el envío tampoco le manda */ }
}

export async function borraPorId(id: string): Promise<void> {
  await tabla().delete().eq("id", id);
}

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fcmConfigured, sendPush } from "@/lib/fcm";
import { sendToSub, type Sub } from "@/lib/clockin/notify";
import { canalDelPush, creadorPuedeAvisar, EDAD_MAXIMA_DEL_PUSH_MS, KINDS_CON_PUSH, textoDelPush, textoDeServidor } from "@/lib/push-de-avisos";
import { planDeCorte, yaPasoAlgunCorte, type OrdenPendiente } from "@/lib/corte-de-pendientes";
import { filtroActivos } from "@/lib/baja";
import { decideAviso, kindsQuePuedenSonar, renglonesDeLaBase, type RenglonDeAviso } from "@/lib/avisos-config";
import { nowHHMM, todayISO } from "@/lib/utils";

// ============================================================
// El push de los avisos del hub, desde el servidor (2026-12-05). Ver `push-de-avisos.ts` para el porqué.
//
// Sin duplicados: antes de mandar, se RECLAMA la fila (`pushed_at` de null a ahora, en una sola sentencia). Lo
// mandan `/api/push` (el navegador, al instante) y `/api/cron/avisos-al-telefono` (el trigger y pg_cron); el
// que llega segundo no reclama nada y no manda.
//
// Sin la migración 381 (columna `pushed_at`) se comporta como antes: `/api/push` manda sin reclamar, y el barrido
// no hace nada.
// ============================================================

type Admin = SupabaseClient;

/** ¿El error es «esa columna/tabla no existe» (migración sin aplicar)? */
export function faltaEnLaBase(e: { code?: string; message?: string } | null | undefined, nombre: string): boolean {
  if (!e) return false;
  return ["42703", "42P01", "PGRST204", "PGRST205"].includes(e.code ?? "") || (e.message ?? "").includes(nombre);
}

const webListo = () => !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

export interface Mensaje { title: string; body: string; data?: Record<string, string>; url?: string; tag?: string }

/**
 * Manda a UNA persona por su sistema (`propio`), o por el otro si no tiene ninguno registrado en el suyo.
 * Nunca por los dos. Limpia los registros muertos.
 */
export async function enviaAPersona(admin: Admin, userId: string, propio: "fcm" | "web", msg: Mensaje): Promise<{ canal: "fcm" | "web" | null; enviados: number }> {
  const [{ data: tokens }, { data: subs }] = await Promise.all([
    admin.from("device_tokens").select("token").eq("user_id", userId),
    admin.schema("clockin").from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("employee_id", userId),
  ]);
  const t = (tokens ?? []).map((r) => r.token as string);
  const s = (subs ?? []) as (Sub & { id: string })[];
  const canal = canalDelPush(propio, { fcm: t.length, web: s.length, fcmListo: fcmConfigured(), webListo: webListo() });
  if (canal === "fcm") {
    const r = await sendPush(t, { title: msg.title, body: msg.body, data: msg.data });
    if (r.dead.length) await admin.from("device_tokens").delete().in("token", r.dead);
    return { canal, enviados: r.sent };
  }
  if (canal === "web") {
    let enviados = 0;
    for (const sub of s) {
      const r = await sendToSub(sub, { title: msg.title, body: msg.body, url: msg.url, tag: msg.tag });
      if (r.ok) enviados++;
      if (r.gone) await admin.schema("clockin").from("push_subscriptions").delete().eq("id", sub.id);
    }
    return { canal, enviados };
  }
  return { canal: null, enviados: 0 };
}

interface FilaDeAviso { id: string; user_id: string; message: string; message_es?: string | null; kind: string; delivery_id: string | null; created_at: string; created_by?: string | null }
const COLUMNAS = "id, user_id, message, message_es, kind, delivery_id, created_at";
const COLUMNAS_381 = COLUMNAS + ", created_by";

/**
 * La configuración del Notification Center (migración 387), o null si no está (o no se puede leer): entonces todo
 * como antes, con `KINDS_CON_PUSH`. Nunca lanza.
 */
export async function leeConfigDeAvisos(admin: Admin): Promise<RenglonDeAviso[] | null> {
  try {
    const [a, c] = await Promise.all([
      admin.from("avisos_config").select("fila, categoria, titulo_en, titulo_es, encendido, controlable, nota"),
      admin.from("avisos_config_celdas").select("fila, columna, kinds, campana, push"),
    ]);
    if (a?.error || c?.error || !Array.isArray(a?.data) || !Array.isArray(c?.data) || !a.data.length) return null;
    return renglonesDeLaBase(a.data as never, c.data as never);
  } catch {
    return null;
  }
}

/** Reclama y empuja un aviso. Devuelve por qué no salió, si no salió. */
export async function empujaAviso(admin: Admin, id: string, ahora = Date.now(), configDada?: RenglonDeAviso[] | null): Promise<{ enviados: number; canal?: string | null; omitido?: string }> {
  // Notification Center (387): lo que el admin apagó no suena; lo que encendió con push, sí.
  const config = configDada === undefined ? await leeConfigDeAvisos(admin) : configDada;
  const suenan = kindsQuePuedenSonar(config, KINDS_CON_PUSH);
  const desde = new Date(ahora - EDAD_MAXIMA_DEL_PUSH_MS).toISOString();
  let fila: FilaDeAviso | null = null;
  const reclamo = await admin.from("notifications").update({ pushed_at: new Date(ahora).toISOString() })
    .eq("id", id).is("pushed_at", null).in("kind", suenan).gte("created_at", desde)
    .select(COLUMNAS_381).maybeSingle();
  let con381 = true;
  if (reclamo.error) {
    con381 = false;
    if (!faltaEnLaBase(reclamo.error, "pushed_at")) return { enviados: 0, omitido: "error" };
    // Sin la 381: como antes, sin reclamo.
    const { data } = await admin.from("notifications").select(COLUMNAS).eq("id", id).maybeSingle();
    const f = data as FilaDeAviso | null;
    if (f && suenan.includes(f.kind) && f.created_at >= desde) fila = f;
  } else {
    fila = reclamo.data as FilaDeAviso | null;
  }
  if (!fila) return { enviados: 0, omitido: "ya enviado, viejo o no suena" };

  const { data: perfil } = await admin.from("profiles").select(config ? "language, role, permissions" : "language").eq("id", fila.user_id).maybeSingle();
  const lang = (perfil as { language?: string | null } | null)?.language;
  if (config) {
    const p = perfil as { role?: string | null; permissions?: string[] | null } | null;
    if (!decideAviso(config, fila.kind, { role: p?.role ?? "", permissions: p?.permissions ?? [] }).push) return { enviados: 0, omitido: "apagado en Notification Center" };
  }
  let texto: { title: string; body: string };
  if (con381 && fila.created_by) {
    // Lo insertó un navegador: se comprueba quién lo creó, y el texto lo arma el servidor (no se confía en `message`).
    const [{ data: creador }, { data: orden }] = await Promise.all([
      admin.from("profiles").select("id, role, full_name").eq("id", fila.created_by).maybeSingle(),
      fila.delivery_id
        ? admin.from("deliveries").select("order_no, order_code, created_by, assigned_sales_rep, assigned_driver").eq("id", fila.delivery_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const o = orden as { order_no: number | null; order_code: string | null; created_by: string | null; assigned_sales_rep: string | null; assigned_driver: string | null } | null;
    if (!creadorPuedeAvisar({ creador: creador as never, destinatario: fila.user_id, orden: o })) return { enviados: 0, omitido: "quien lo creó no puede avisar" };
    const etiqueta = o ? (o.order_code ? `#${o.order_code}` : o.order_no != null ? `#${o.order_no}` : null) : null;
    texto = textoDeServidor(fila.kind, etiqueta, lang);
  } else {
    // Lo insertó el servidor (created_by nulo), o la 381 aún no está y lo autorizó `/api/push` con la sesión.
    texto = textoDelPush(fila, lang);
  }
  const { title, body } = texto;
  const r = await enviaAPersona(admin, fila.user_id, "fcm", {
    title, body,
    data: { kind: fila.kind ?? "", delivery_id: fila.delivery_id ?? "" },
    url: fila.delivery_id ? `/?order=${fila.delivery_id}` : "/",
    tag: `aviso-${fila.id}`,
  });
  return { enviados: r.enviados, canal: r.canal };
}

/** Todos los avisos que suenan, recientes y sin empujar. */
export async function barreAvisos(admin: Admin, ahora = Date.now()): Promise<{ revisados: number; enviados: number; sinColumna?: boolean }> {
  const config = await leeConfigDeAvisos(admin);
  const { data, error } = await admin.from("notifications").select("id")
    .is("pushed_at", null).in("kind", kindsQuePuedenSonar(config, KINDS_CON_PUSH))
    .gte("created_at", new Date(ahora - EDAD_MAXIMA_DEL_PUSH_MS).toISOString())
    .order("created_at").limit(200);
  if (error) return { revisados: 0, enviados: 0, sinColumna: faltaEnLaBase(error, "pushed_at") };
  let enviados = 0;
  for (const { id } of data ?? []) enviados += (await empujaAviso(admin, id as string, ahora, config)).enviados;
  return { revisados: (data ?? []).length, enviados };
}

/**
 * La escalada de la hora de corte, en el servidor. Idempotente: cada paso (orden + gerentes/vendedor + hora) se
 * reclama en `avisos_de_corte` con la fecha del día; sin la 381, se mira si ya hay ese aviso hoy.
 */
export async function escalaPendientes(admin: Admin): Promise<{ pasos: number; avisos: number }> {
  const { data: ajustes } = await admin.from("settings").select("manager_pending_cutoff, sales_pending_cutoff").eq("id", 1).maybeSingle();
  const corteGerentes = (ajustes as { manager_pending_cutoff?: string | null } | null)?.manager_pending_cutoff ?? null;
  const corteVentas = (ajustes as { sales_pending_cutoff?: string | null } | null)?.sales_pending_cutoff ?? null;
  const ahora = nowHHMM();
  if (!yaPasoAlgunCorte(ahora, corteGerentes, corteVentas)) return { pasos: 0, avisos: 0 };

  const [{ data: pend }, { data: gers }] = await Promise.all([
    admin.from("deliveries").select("id, order_no, order_code, order_suffix, relay_step, created_by, assigned_sales_rep").eq("stage", "pending"),
    // Matriz 2026-12-07 (fila 5): Manager + AP. AP = todo `accounting` (la app no distingue AP de AR).
    admin.from("profiles").select("id").in("role", ["manager", "accounting"]).or(filtroActivos()),
  ]);
  const plan = planDeCorte({
    ahora, corteGerentes, corteVentas,
    pendientes: (pend ?? []) as OrdenPendiente[],
    gerentes: (gers ?? []).map((g) => g.id as string),
  });
  if (!plan.length) return { pasos: 0, avisos: 0 };

  const dia = todayISO();
  let pasos = 0, avisos = 0;
  for (const p of plan) {
    const reclamo = await admin.from("avisos_de_corte").upsert({ clave: p.clave, dia }, { onConflict: "clave,dia", ignoreDuplicates: true }).select("clave");
    if (reclamo.error) {
      if (!faltaEnLaBase(reclamo.error, "avisos_de_corte")) continue;
      // Sin la 381: ¿ya salió este aviso de esta orden en las últimas 16 h?
      const s = p.seeds[0];
      const { data: ya } = await admin.from("notifications").select("id").eq("delivery_id", s.delivery_id!).eq("kind", s.kind)
        .gte("created_at", new Date(Date.now() - 16 * 3600_000).toISOString()).limit(1);
      if ((ya ?? []).length) continue;
    } else if (!(reclamo.data ?? []).length) continue;   // ya lo había reclamado otra corrida
    const filas = p.seeds.map((s) => ({ id: crypto.randomUUID(), ...s }));
    const { error } = await admin.from("notifications").insert(filas);
    if (error) continue;
    pasos++; avisos += filas.length;
    for (const f of filas) await empujaAviso(admin, f.id);
  }
  // Las claves de más de una semana ya no sirven.
  await admin.from("avisos_de_corte").delete().lt("dia", new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10));
  return { pasos, avisos };
}

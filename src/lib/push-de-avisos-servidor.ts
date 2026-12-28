import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { avisaAlEscritorio } from "@/lib/avisos-escritorio/servidor";
import { cuentaApagada } from "@/lib/avisos-web/olvida";
import { suenaEnTodos } from "@/lib/avisos-web/en-todos";
import { repartePush, type Mensaje } from "@/lib/reparte-push";
import type { Sub } from "@/lib/web-push-envio";
import { creadorPuedeAvisar, EDAD_MAXIMA_DEL_PUSH_MS, KINDS_CON_PUSH, textoDelPush, textoDeServidor } from "@/lib/push-de-avisos";
import { planDeCorte, yaPasoAlgunCorte, type OrdenPendiente } from "@/lib/corte-de-pendientes";
import { filtroActivos } from "@/lib/baja";
import { decideAviso, kindsQuePuedenSonar, renglonesDeLaBase, type RenglonDeAviso } from "@/lib/avisos-config";
import { destinoDelAviso } from "@/lib/destino-del-aviso";
import { nowHHMM, todayISO } from "@/lib/utils";

// ============================================================
// El push de los avisos del hub, desde el servidor (2026-12-05). Ver `push-de-avisos.ts` para el porqué.
//
// Sin duplicados: antes de mandar, se RECLAMA la fila (`pushed_at` de null a ahora, en una sola sentencia). Lo
// mandan `/api/push` (el navegador, al instante) y `/api/cron/avisos-al-telefono` (el trigger y pg_cron); el
// que llega segundo no reclama nada y no manda. Si no llegó a ningún aparato por un fallo rápido que pasa (un corte de
// red, un 5xx del servicio de push, la base), el reclamo se suelta y el barrido lo reintenta: ver `empujaAviso`.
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

/**
 * Desde aquí, una fila de `device_tokens` dice de quién es el teléfono: con la 445 aplicada (2026-12-27 03:12:39 UTC, ya
 * publicado `/api/push/app`) solo la escribe esa ruta, que lo cambia de dueño, y cada arranque de la app pone la fecha al día.
 * Una anterior puede ser de quien tuvo antes el teléfono. No se borra: sigue sonando, con `msg.neutro` si el aviso lo trae.
 */
export const REGISTRO_DE_FIAR_DESDE = Date.parse("2026-12-27T03:13:00Z");

/**
 * LA función para mandar un push a una persona: `enviaAPersona(createAdminClient(), userId, { title, body, url, tag, data })`.
 * Llega a todos sus aparatos (la app de Android, los navegadores e iPhones con los avisos encendidos, y la app de Windows si está abierta), una vez en cada
 * uno, y limpia los registros muertos. A una cuenta dada de baja no le manda nada. Quien la llama decide ANTES si toca avisar y a quién: no mira el Notification
 * Center (para un aviso de la campana se usa `empujaAviso`, que sí). `url` es una ruta del hub («/home/…»); el mismo
 * `tag` reemplaza el aviso anterior en vez de apilarlo (uno por conversación, por ejemplo); `data` solo la lee la app de
 * Android. El texto se ve con el teléfono bloqueado: lo mínimo; si dice algo privado, con su `neutro`. Si la base no deja leer
 * una de las dos listas de aparatos, manda a la otra; lanza solo si no llegó a ninguno, ni pudo llegar (no saber qué
 * aparatos tiene no es lo mismo que no tener ninguno).
 */
export async function enviaAPersona(admin: Admin, userId: string, msg: Mensaje): ReturnType<typeof repartePush> {
  const [{ data: tokens, error: sinTokens }, { data: subs, error: sinSubs }] = await Promise.all([
    admin.from("device_tokens").select("token, updated_at").eq("user_id", userId),
    admin.schema("clockin").from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("employee_id", userId),
  ]);
  const t = (tokens ?? []).map((r) => r.token as string);
  // Sin fecha legible, tampoco es de fiar.
  const deAntes = (tokens ?? []).filter((r) => !(Date.parse(r.updated_at as string) >= REGISTRO_DE_FIAR_DESDE)).map((r) => r.token as string);
  const s = (subs ?? []) as (Sub & { id: string })[];
  if (await cuentaApagada(userId)) return { canal: null, enviados: 0 };
  // La app de escritorio va aparte y a la vez: no cuenta como aparato ni cambia si se reintenta. Un reintento la vuelve a
  // avisar, y ella descarta el repetido.
  const enTodos = await suenaEnTodos(userId, t, s);
  const [r] = await Promise.all([repartePush({
    tokens: t, deAntes, subs: s, msg, para: userId, enTodos,
    borraTokens: (muertos) => admin.from("device_tokens").delete().in("token", muertos),
    borraSub: (id) => admin.schema("clockin").from("push_subscriptions").delete().eq("id", id),
  }), avisaAlEscritorio(userId, msg)]);
  const error = sinTokens ?? sinSubs;
  if (!error) return r;
  const codigo = error.code || "sin código";
  if (!r.enviados && !r.dudosos) throw Object.assign(new Error(`no se pudieron leer los aparatos (${codigo})`), { code: codigo });
  console.error(`[push] no se pudieron leer los ${sinTokens ? "teléfonos" : "navegadores"}: ${codigo}`);
  return r;
}

interface FilaDeAviso { id: string; user_id: string; message: string; message_es?: string | null; kind: string; delivery_id: string | null; created_at: string; created_by?: string | null; link?: string | null }
const COLUMNAS = "id, user_id, message, message_es, kind, delivery_id, created_at";
const COLUMNAS_381 = COLUMNAS + ", created_by";
/** ¿Falta justo la columna `link` (243)? Se repite la lectura sin ella: el aviso sale igual, sin su enlace. */
const faltaElEnlace = (e: { code?: string; message?: string } | null | undefined) =>
  ["42703", "PGRST204"].includes(e?.code ?? "") && /\blink\b/.test(e?.message ?? "");

/**
 * A dónde lleva el push al tocarlo: a lo mismo que la campana (`destinoDelAviso`), o al inicio. El `link` pudo escribirlo
 * un navegador, y tocar un aviso no puede hacer nada más que abrir una pantalla.
 */
// Regla única de rutas de aviso (servidor, estado.ts y avisos-sw.js): de este origen, y ningún segmento del pathname, ya decodificado y en minúsculas, es exactamente «api» o «auth»; si no vale, «/».
export function rutaDelAviso(n: { kind: string; delivery_id: string | null; link?: string | null }): string {
  const ruta = destinoDelAviso(n);
  if (!ruta?.startsWith("/") || ruta.startsWith("//") || ruta.includes("\\")) return "/";
  try {
    const segmentos = decodeURIComponent(ruta.split(/[?#]/)[0]).toLowerCase().split("/");
    return segmentos.includes("api") || segmentos.includes("auth") ? "/" : ruta;
  } catch {
    return "/";
  }
}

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

/**
 * Reclama y empuja un aviso. Devuelve por qué no salió, si no salió. Nunca lanza por el envío.
 *
 * Si no llegó a NINGÚN aparato por un fallo rápido que pasa (red, 5xx, base), se suelta el reclamo y lo vuelve a tomar CADA
 * barrido mientras el aviso tenga menos de `EDAD_MAXIMA_DEL_PUSH_MS`: el de pg_cron (cada 2 min) y el que lanza cada inserción
 * de un aviso que suena. No hay contador: el tope es la edad. Lo que falla despacio no se suelta
 * (`sendToSub`): repetir la espera en cada barrido dejaría sin salir a los que van detrás. Si llegó a alguno, o pudo llegar
 * (`dudosos`), tampoco: ese aparato lo recibiría otra vez. Y lo que se calló por una regla (Notification Center, quien lo creó no puede avisar, no hay aparatos) se queda reclamado.
 */
export async function empujaAviso(admin: Admin, id: string, ahora = Date.now(), configDada?: RenglonDeAviso[] | null): Promise<{ enviados: number; canal?: string | null; omitido?: string }> {
  // Notification Center (387): lo que el admin apagó no suena; lo que encendió con push, sí.
  const config = configDada === undefined ? await leeConfigDeAvisos(admin) : configDada;
  const suenan = kindsQuePuedenSonar(config, KINDS_CON_PUSH);
  const desde = new Date(ahora - EDAD_MAXIMA_DEL_PUSH_MS).toISOString();
  let fila: FilaDeAviso | null = null;
  const reclama = (columnas: string) => admin.from("notifications").update({ pushed_at: new Date(ahora).toISOString() })
    .eq("id", id).is("pushed_at", null).in("kind", suenan).gte("created_at", desde)
    .select(columnas).maybeSingle();
  let reclamo = await reclama(COLUMNAS_381 + ", link");
  if (faltaElEnlace(reclamo.error)) reclamo = await reclama(COLUMNAS_381);
  let con381 = true;
  if (reclamo.error) {
    con381 = false;
    if (!faltaEnLaBase(reclamo.error, "pushed_at")) return { enviados: 0, omitido: "error" };
    // Sin la 381: como antes, sin reclamo.
    const lee = (columnas: string) => admin.from("notifications").select(columnas).eq("id", id).maybeSingle();
    let leida = await lee(COLUMNAS + ", link");
    if (faltaElEnlace(leida.error)) leida = await lee(COLUMNAS);
    const f = leida.data as FilaDeAviso | null;
    if (f && suenan.includes(f.kind) && f.created_at >= desde) fila = f;
  } else {
    fila = reclamo.data as FilaDeAviso | null;
  }
  if (!fila) return { enviados: 0, omitido: "ya enviado, viejo o no suena" };
  // Una línea por cada vez, con el tipo de aviso y nada de la persona: es el único rastro cuando lo que falla es la app de Android.
  const { kind } = fila;
  const suelta = async (porque: string) => {
    console.error(`[push] ${kind} no salió (${porque})${con381 ? ": se reintenta" : ""}`);
    if (!con381) return;
    try {
      const { error } = await admin.from("notifications").update({ pushed_at: null }).eq("id", id);
      if (error) console.error("[push] no se pudo soltar un aviso para reintentarlo:", error.code);
    } catch (e) {
      console.error("[push] no se pudo soltar un aviso para reintentarlo:", (e as Error).name);
    }
  };

  const { data: perfil, error: sinPerfil } = await admin.from("profiles").select(config ? "language, role, permissions" : "language").eq("id", fila.user_id).maybeSingle();
  const lang = (perfil as { language?: string | null } | null)?.language;
  if (config) {
    // Sin saber el puesto no se puede decidir: eso es un fallo de la base, no una regla.
    if (sinPerfil) { await suelta("base " + sinPerfil.code); return { enviados: 0, omitido: "error" }; }
    const p = perfil as { role?: string | null; permissions?: string[] | null } | null;
    if (!decideAviso(config, fila.kind, { role: p?.role ?? "", permissions: p?.permissions ?? [] }).push) return { enviados: 0, omitido: "apagado en Notification Center" };
  }
  let texto: { title: string; body: string };
  if (con381 && fila.created_by) {
    // Lo insertó un navegador: se comprueba quién lo creó, y el texto lo arma el servidor (no se confía en `message`).
    const [{ data: creador, error: sinCreador }, { data: orden, error: sinOrden }] = await Promise.all([
      admin.from("profiles").select("id, role, full_name").eq("id", fila.created_by).maybeSingle(),
      fila.delivery_id
        ? admin.from("deliveries").select("order_no, order_code, created_by, assigned_sales_rep, assigned_driver").eq("id", fila.delivery_id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (sinCreador || sinOrden) { await suelta("base " + (sinCreador ?? sinOrden)?.code); return { enviados: 0, omitido: "error" }; }
    const o = orden as { order_no: number | null; order_code: string | null; created_by: string | null; assigned_sales_rep: string | null; assigned_driver: string | null } | null;
    if (!creadorPuedeAvisar({ creador: creador as never, destinatario: fila.user_id, orden: o })) return { enviados: 0, omitido: "quien lo creó no puede avisar" };
    const etiqueta = o ? (o.order_code ? `#${o.order_code}` : o.order_no != null ? `#${o.order_no}` : null) : null;
    texto = textoDeServidor(fila.kind, etiqueta, lang);
  } else {
    // Lo insertó el servidor (created_by nulo), o la 381 aún no está y lo autorizó `/api/push` con la sesión.
    texto = textoDelPush(fila, lang);
  }
  const { title, body } = texto;
  let r: Awaited<ReturnType<typeof enviaAPersona>>;
  try {
    r = await enviaAPersona(admin, fila.user_id, {
      title, body,
      // `aviso`: con él la app de Android lee la fila, con la sesión de la persona, y sabe qué abrir (`avisos-app/toque.ts`).
      data: { kind: fila.kind ?? "", delivery_id: fila.delivery_id ?? "", aviso: fila.id },
      url: rutaDelAviso(fila),
      tag: `aviso-${fila.id}`,
    });
  } catch (e) {
    await suelta("base " + ((e as { code?: string }).code ?? "sin código"));
    return { enviados: 0, omitido: "error" };
  }
  if (!r.enviados && !r.dudosos && r.temporales) await suelta(`${r.temporales} fallos que pasan`);
  return { enviados: r.enviados, canal: r.canal };
}

/** La función del barrido muere a los 60 s (`maxDuration`): pasado esto no se toma otro aviso, para acabar bien el que está a medias. */
export const TOPE_DEL_BARRIDO_MS = 45_000;

/** Todos los avisos que suenan, recientes y sin empujar. `quedan`: los que no dio tiempo; siguen sin reclamar, para el siguiente. */
export async function barreAvisos(admin: Admin, ahora = Date.now()): Promise<{ revisados: number; enviados: number; quedan: number; sinColumna?: boolean }> {
  const empezo = Date.now();
  const config = await leeConfigDeAvisos(admin);
  const { data, error } = await admin.from("notifications").select("id")
    .is("pushed_at", null).in("kind", kindsQuePuedenSonar(config, KINDS_CON_PUSH))
    .gte("created_at", new Date(ahora - EDAD_MAXIMA_DEL_PUSH_MS).toISOString())
    .order("created_at").limit(200);
  if (error) return { revisados: 0, enviados: 0, quedan: 0, sinColumna: faltaEnLaBase(error, "pushed_at") };
  const ids = (data ?? []).map((r) => r.id as string);
  let enviados = 0, revisados = 0;
  for (const id of ids) {
    if (Date.now() - empezo >= TOPE_DEL_BARRIDO_MS) break;
    enviados += (await empujaAviso(admin, id, ahora, config)).enviados;
    revisados++;
  }
  return { revisados, enviados, quedan: ids.length - revisados };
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

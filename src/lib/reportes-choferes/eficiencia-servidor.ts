import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BUSINESS_TZ } from "@/lib/utils";
import { filtroActivos } from "@/lib/baja";
import { palletsDeLaOrden } from "@/lib/pallets";
import { leeConOpcionales } from "@/lib/columnas-opcionales";
import { fechaEnZona } from "@/lib/route-plan/llegadas";
import { instanteLocalISO } from "@/lib/route-times/tiempos";
import { formateadorDeFecha } from "@/lib/formateador";
import { enviaAPersona, faltaEnLaBase } from "@/lib/push-de-avisos-servidor";
import type { NamedLocation } from "@/lib/types";
import { conLlaveDeServicio, type DiasCargados } from "./carga";
import { sitioDeRecogida, PRECISION_MAX_M, type FilaDeEntrega } from "./arma";
import { eligeRastro, type PuntoDeRastro } from "./rastro";
import { eficienciaDelDia, recogidasSinMarcar, NOTA_AUTO_GPS, KIND_RECOGIDA_AUTO_GPS, type FilaDeEficiencia, type RecogidaSinMarcar } from "./eficiencia";

// ============================================================
// «Eficiencia del día» en el servidor: las filas (al vuelo y para el histórico) y la revisión de recogidas no marcadas.
// Solo servidor. Lo que escribe, y con qué llave, está dicho en cada función.
// ============================================================

const TROZO = 150;
const trozos = <T,>(xs: readonly T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** Las filas de los días ya cargados (`cargaDias`). Lee con el cliente que se le dé cuántas recogidas marcó el GPS. */
export async function filasDeEficiencia(db: SupabaseClient, c: DiasCargados): Promise<FilaDeEficiencia[]> {
  const pallets = new Map(c.crudos.entregas.map((d) => [d.id, palletsDeLaOrden(d)]));
  const auto = new Set<string>();
  for (const t of trozos(c.crudos.entregas.map((d) => d.id), TROZO)) {
    const { data } = await db.from("order_events").select("delivery_id").eq("kind", "picked_up").like("note", `${NOTA_AUTO_GPS}%`).in("delivery_id", t).limit(5000);
    for (const f of (data ?? []) as { delivery_id: string }[]) auto.add(f.delivery_id);
  }
  return c.dias.map((d) => eficienciaDelDia({
    informe: d.informe, rastro: d.rastro, tiendas: c.tiendas, pallets,
    pickupsAuto: new Set(d.informe.paradas.filter((p) => p.tipo === "P" && auto.has(p.ordenId)).map((p) => p.ordenId)).size,
  }));
}

/** Una fila para `driver_day_efficiency` (413). */
export const filaDeLaTabla = (f: FilaDeEficiencia, calculadoEn: string) => ({
  driver_id: f.choferId, day: f.fecha, driver_name: f.chofer, fuente: f.fuente, camion: f.camion,
  min_tienda: f.minTienda, visitas_tienda: f.visitasTienda, min_ruta: f.minRuta, salida_at: f.salida != null ? new Date(f.salida).toISOString() : null,
  regreso_at: f.regreso != null ? new Date(f.regreso).toISOString() : null, volvio: f.volvio,
  millas_gps: f.millasGps, millas_planeadas: f.millasPlan, min_entregas: f.minEntregas, entregas: f.entregas, entregas_con_visita: f.entregasConVisita,
  pallets_recogidos: f.palletsRecogidos, pallets_entregados: f.palletsEntregados, pickups_auto: f.pickupsAuto, escaso: f.escaso, calculado_en: calculadoEn,
});
type FilaGuardada = ReturnType<typeof filaDeLaTabla>;

/** De la tabla a la fila de pantalla. */
export const filaDeLaBase = (r: FilaGuardada): FilaDeEficiencia => ({
  fecha: String(r.day).slice(0, 10), choferId: r.driver_id, chofer: r.driver_name, fuente: r.fuente, camion: r.camion,
  minTienda: r.min_tienda, visitasTienda: r.visitas_tienda ?? 0, minRuta: r.min_ruta,
  salida: r.salida_at ? Date.parse(r.salida_at) : null, regreso: r.regreso_at ? Date.parse(r.regreso_at) : null, volvio: !!r.volvio,
  millasGps: r.millas_gps == null ? null : Number(r.millas_gps), millasPlan: r.millas_planeadas == null ? null : Number(r.millas_planeadas),
  minEntregas: r.min_entregas, entregas: r.entregas ?? 0, entregasConVisita: r.entregas_con_visita ?? 0,
  palletsRecogidos: Number(r.pallets_recogidos ?? 0), palletsEntregados: Number(r.pallets_entregados ?? 0), pickupsAuto: r.pickups_auto ?? 0, escaso: !!r.escaso,
});

/** El histórico de un día (con la RLS de quien lee). `null` si la tabla no está (413 sin aplicar) o no hay filas. */
export async function leeHistorico(db: SupabaseClient, fecha: string): Promise<FilaDeEficiencia[] | null> {
  const { data, error } = await db.from("driver_day_efficiency").select("*").eq("day", fecha).limit(500);
  if (error || !data?.length) return null;
  return (data as FilaGuardada[]).map(filaDeLaBase);
}

/** Guarda (upsert por chofer y día) con la llave de servicio. Devuelve cuántas, o el motivo si no pudo. */
export async function guardaHistorico(admin: SupabaseClient, filas: readonly FilaDeEficiencia[]): Promise<{ guardadas: number; error?: string }> {
  const ahora = new Date().toISOString();
  const conChofer = filas.filter((f) => f.choferId);
  if (!conChofer.length) return { guardadas: 0 };
  const { error } = await admin.from("driver_day_efficiency").upsert(conChofer.map((f) => filaDeLaTabla(f, ahora)), { onConflict: "driver_id,day" });
  if (error) return { guardadas: 0, error: faltaEnLaBase(error, "driver_day_efficiency") ? "sin la 413" : "error" };
  return { guardadas: conChofer.length };
}

// ---------------------------------------------------------------------------------------------------------------
// Recogidas no marcadas (decisión 3)
// ---------------------------------------------------------------------------------------------------------------

type FilaPorRecoger = Pick<FilaDeEntrega, "id" | "order_code" | "store" | "pickup_name" | "pickup_point_lat" | "pickup_point_lng" | "assigned_driver"> & { order_no: number | null; invoice_num: string | null; relay_step: number | null };
const HORA = /^([0-2]\d):([0-5]\d)/;

export interface DecisionDeRecogida extends RecogidaSinMarcar { chofer: string; choferId: string; etiqueta: string; asignadoTal: string }
export interface ResultadoDeRecogidas { hoy: string; listas: number; choferes: number; decisiones: DecisionDeRecogida[]; marcadas: number; avisos: number; sinEvento: number; seco: boolean }

/**
 * Busca las órdenes «ready» de hoy cuyo chofer el GPS vio en la tienda de recogida y que salió sin marcarlas, y (si no
 * es `seco`) las marca recogidas con la hora de salida, deja un evento `picked_up` con la nota `[GPS auto]` y avisa
 * al chofer y a logística por la campana y el teléfono.
 *
 * Idempotente: la escritura es condicional (`stage = 'ready'` y el mismo chofer); el evento y los avisos solo salen si
 * ESA escritura cambió la fila, así que dos corridas a la vez no duplican nada.
 * Barata cuando no hay nada: si no hay órdenes «ready» con chofer para hoy, una sola consulta y fuera.
 * Se escribe con la llave de servicio, como hace una función de la base: el guard de etapas (409) deja pasar al
 * servidor (sin `auth.uid()`), así que aquí se respeta a mano el único salto que la app le permite al chofer al
 * recoger: `ready → picked_up`.
 */
export async function revisaRecogidas(admin: SupabaseClient, opciones: { ahora?: number; seco?: boolean } = {}): Promise<ResultadoDeRecogidas> {
  const ahora = opciones.ahora ?? Date.now(), seco = opciones.seco ?? false;
  const hoy = fechaEnZona(new Date(ahora).toISOString(), BUSINESS_TZ);
  const res: ResultadoDeRecogidas = { hoy, listas: 0, choferes: 0, decisiones: [], marcadas: 0, avisos: 0, sinEvento: 0, seco };

  // `devolucion_num` (440), si la base ya la tiene: dónde se recoge una devolución no lo dice su `store` (`sitioDeRecogida`).
  const { data: listas, error } = await leeConOpcionales<unknown[] | null>((columnas) => admin.from("deliveries")
    .select(columnas)
    // Los pasos de un relevo no: su recogida espera a que el paso anterior se entregue (guard_relevo, 256).
    .eq("delivery_date", hoy).eq("stage", "ready").not("assigned_driver", "is", null).not("is_training", "is", true).is("relay_step", null).limit(500),
    "id, order_code, order_no, invoice_num, store, pickup_name, pickup_point_lat, pickup_point_lng, assigned_driver, relay_step", ["devolucion_num"]);
  if (error) throw new Error("deliveries");
  let filas = (listas ?? []) as FilaPorRecoger[];
  res.listas = filas.length;
  if (!filas.length) return res;
  // Una que el GPS ya marcó y alguien devolvió a «ready» (deshacer) no se vuelve a marcar: la persona decidió.
  const { data: yaAuto } = await admin.from("order_events").select("delivery_id").eq("kind", "picked_up").like("note", `${NOTA_AUTO_GPS}%`).in("delivery_id", filas.map((f) => f.id)).limit(2000);
  const marcadasAntes = new Set(((yaAuto ?? []) as { delivery_id: string }[]).map((e) => e.delivery_id));
  filas = filas.filter((f) => !marcadasAntes.has(f.id));
  if (!filas.length) return res;

  const [ajustes, gente] = await Promise.all([
    admin.from("settings").select("stores").eq("id", 1).maybeSingle(),
    admin.from("profiles").select("id, full_name").eq("role", "driver").or(filtroActivos()),
  ]);
  const tiendas = ((ajustes.data?.stores ?? []) as NamedLocation[]).flatMap((s) => (typeof s.lat === "number" && typeof s.lng === "number" ? [{ name: s.name, lat: s.lat, lng: s.lng }] : []));
  const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  const idDe = new Map(((gente.data ?? []) as { id: string; full_name: string }[]).map((c) => [norm(c.full_name), c.id]));
  const porChofer = new Map<string, { nombre: string; filas: FilaPorRecoger[] }>();
  for (const f of filas) {
    const id = idDe.get(norm(f.assigned_driver));
    if (!id) continue;
    const g = porChofer.get(id) ?? { nombre: f.assigned_driver!.trim(), filas: [] };
    g.filas.push(f); porChofer.set(id, g);
  }
  res.choferes = porChofer.size;
  if (!porChofer.size || !tiendas.length) return res;
  const choferIds = [...porChofer.keys()];
  const ini = instanteLocalISO(hoy, 0, BUSINESS_TZ) ?? `${hoy}T00:00:00Z`;

  const [etas, propias] = await Promise.all([
    admin.from("delivery_eta_plans").select("delivery_id, eta").eq("plan_date", hoy).eq("kind", "P").in("delivery_id", filas.map((f) => f.id)).limit(2000),
    admin.from("order_events").select("created_by, created_at").eq("kind", "picked_up").in("created_by", choferIds).gte("created_at", ini).limit(2000),
  ]);
  const etaDe = new Map<string, number>();
  for (const e of (etas.data ?? []) as { delivery_id: string; eta: string }[]) {
    const m = HORA.exec(e.eta ?? "");
    const iso = m ? instanteLocalISO(hoy, Number(m[1]) * 60 + Number(m[2]), BUSINESS_TZ) : null;
    if (iso) etaDe.set(e.delivery_id, Date.parse(iso));
  }

  // El rastro: el camión (la misma copia compartida que el mapa en vivo; aquí basta que tenga 10 min, el mismo umbral de
  // la marca, para no reescribir la fila de hoy de cada camión en cada corrida) y, sin él, el teléfono.
  const servicio = await conLlaveDeServicio(choferIds.map((choferId) => ({ choferId, fecha: hoy })), [], hoy, hoy, { refrescoDeHoyMs: 10 * 60_000, aceptaViejo: true });
  const conCamion = new Set(servicio.camiones.filter((c) => c.puntos.length >= 20).map((c) => c.choferId));
  const sinCamion = choferIds.filter((id) => !conCamion.has(id));
  const telefono = new Map<string, PuntoDeRastro[]>();
  if (sinCamion.length) {
    const { data } = await admin.from("driver_locations").select("driver_id, lat, lng, accuracy_m, recorded_at").in("driver_id", sinCamion).gte("recorded_at", ini).order("recorded_at").limit(20000);
    for (const p of (data ?? []) as { driver_id: string; lat: number; lng: number; accuracy_m: number | null; recorded_at: string }[]) {
      if (p.accuracy_m != null && p.accuracy_m > PRECISION_MAX_M) continue;
      const xs = telefono.get(p.driver_id) ?? [];
      xs.push({ t: Date.parse(p.recorded_at), lat: p.lat, lng: p.lng });
      telefono.set(p.driver_id, xs);
    }
  }

  for (const [choferId, g] of porChofer) {
    const rastro = eligeRastro(servicio.camiones.find((c) => c.choferId === choferId)?.puntos, telefono.get(choferId));
    const encontradas = recogidasSinMarcar({
      rastro, tiendas, ahora,
      ordenes: g.filas.map((f) => ({ id: f.id, recogida: sitioDeRecogida(f as unknown as FilaDeEntrega, tiendas), etaRecogida: etaDe.get(f.id) ?? null })),
      recogidasPropias: ((propias.data ?? []) as { created_by: string; created_at: string }[]).filter((e) => e.created_by === choferId).map((e) => Date.parse(e.created_at)),
    });
    for (const x of encontradas) {
      const f = g.filas.find((y) => y.id === x.ordenId)!;
      const etiqueta = f.invoice_num?.trim() || f.order_code || (f.order_no != null ? String(f.order_no) : f.id.slice(0, 6));
      res.decisiones.push({ ...x, chofer: g.nombre, choferId, etiqueta, asignadoTal: f.assigned_driver! });
    }
  }
  if (seco || !res.decisiones.length) return res;

  const { data: logistica } = await admin.from("profiles").select("id").eq("role", "logistics").or(filtroActivos());
  const hora = formateadorDeFecha("en-US", { timeZone: BUSINESS_TZ, hour: "numeric", minute: "2-digit" });
  for (const d of res.decisiones) {
    const salida = new Date(d.salida).toISOString();
    // El reclamo: solo una corrida cambia la fila; las demás no reciben nada y no avisan.
    const { data: cambio, error: alMarcar } = await admin.from("deliveries")
      .update({ stage: "picked_up", pickup_gps_at: salida, pickup_lat: d.posicion.lat, pickup_lng: d.posicion.lng })
      .eq("id", d.ordenId).eq("stage", "ready").eq("assigned_driver", d.asignadoTal).select("id");
    if (alMarcar || !cambio?.length) continue;
    res.marcadas++;
    const h = hora.format(d.salida);
    const { error: alApuntar } = await admin.from("order_events").insert({
      delivery_id: d.ordenId, kind: "picked_up", created_by: null,
      note: `${NOTA_AUTO_GPS} Marked picked up automatically: the GPS saw ${d.chofer} at ${d.tienda} and leaving at ${h} without marking it. / Recogida marcada automáticamente: el GPS vio a ${d.chofer} en ${d.tienda} y salir a las ${h} sin marcarla.`,
    });
    // La etapa ya cambió: si el evento no entró, se dice (la nota [GPS auto] es lo que evita volver a marcarla).
    if (alApuntar) { res.sinEvento++; console.warn("[recogidas-por-gps] sin evento para una orden marcada"); }
    const destinatarios = [...new Set([d.choferId, ...((logistica ?? []) as { id: string }[]).map((p) => p.id)])];
    const avisos = destinatarios.map((user_id) => ({
      id: crypto.randomUUID(), user_id, kind: KIND_RECOGIDA_AUTO_GPS, delivery_id: d.ordenId,
      message: `Order #${d.etiqueta} was marked picked up automatically: GPS saw ${d.chofer} leave ${d.tienda} at ${h} without marking it. Check that it's on the truck.`,
      message_es: `La orden #${d.etiqueta} se marcó recogida automáticamente: el GPS vio a ${d.chofer} salir de ${d.tienda} a las ${h} sin marcarla. Revisa que vaya en el camión.`,
    }));
    // La campana: con `pushed_at` ya puesto (381), para que el barrido de avisos-al-telefono no lo mande otra vez; este
    // kind no está en la lista de la base que dispara el push, así que el teléfono se avisa aquí, una vez por persona.
    const enviado = new Date().toISOString();
    let alAvisar = (await admin.from("notifications").insert(avisos.map((a) => ({ ...a, pushed_at: enviado })))).error;
    if (alAvisar && faltaEnLaBase(alAvisar, "pushed_at")) alAvisar = (await admin.from("notifications").insert(avisos)).error;
    if (alAvisar) continue;
    res.avisos += avisos.length;
    const { data: idiomas } = await admin.from("profiles").select("id, language").in("id", destinatarios);
    const es = new Set(((idiomas ?? []) as { id: string; language: string | null }[]).filter((p) => (p.language ?? "").startsWith("es")).map((p) => p.id));
    for (const a of avisos) {
      try {
        await enviaAPersona(admin, a.user_id, "fcm", {
          title: es.has(a.user_id) ? "RTG Hub · Recogida por GPS" : "RTG Hub · GPS pickup", body: es.has(a.user_id) ? a.message_es : a.message,
          data: { kind: KIND_RECOGIDA_AUTO_GPS, delivery_id: d.ordenId }, url: `/?order=${d.ordenId}`, tag: `recogida-auto-${d.ordenId}`,
        });
      } catch { /* sin push: la campana ya está */ }
    }
  }
  return res;
}

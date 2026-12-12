import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NotifSeed } from "@/lib/notifications";
import type { Delivery, DriverIncident, DriverShift } from "@/lib/types";
import type { OrderTypeRules } from "@/lib/required";
import { kpisDeChoferes } from "@/lib/kpi-de-choferes";
import { cifrasDeChofer, sabadoDe, semanasHasta, seriesDeAlmacen, type EventoDeAlmacen, type IdMetrica, type OrdenDeAlmacen } from "@/lib/kpi-metas";
import { diaEnTexas } from "@/lib/almacen-ops/fecha-del-dano";
import { todasLasFilas } from "@/lib/puntualidad";
import { palletsDeLaOrden } from "@/lib/pallets";
import { COLUMNAS_DE_LA_LISTA_SIN_CONTEO } from "@/lib/columnas-de-la-lista";
import { filtroActivos } from "@/lib/baja";
import { KINDS_DE_MARCA } from "@/lib/kinds-de-marca";
import { usoDeLaApp, gpsDeLosInformes, type UsoDeChofer } from "@/lib/uso-de-la-app";
import { marcasPorOrden } from "@/lib/marca-contra-gps";
import { cargaDias, esErrorDeCarga } from "@/lib/reportes-choferes/carga";
import { idDelChofer, type EventoDeMarca, type PersonaDeMarca } from "@/lib/marcado-por";
import { planAvisoSemanal, semanaDelAviso, type PersonaDelAviso } from "@/lib/aviso-semanal-metas";
import { shiftDateISO } from "@/lib/utils";

// ============================================================
// La carga del aviso semanal de metas, con la llave de servicio (el cron no tiene sesión). Lee lo mismo que 🎯 Mis
// metas y /driver-kpis leen en el navegador, y arma el plan con `planAvisoSemanal`. Solo lee: escribir las filas de
// la campana es cosa de la ruta.
// ============================================================

type Admin = SupabaseClient;
type Serie = Map<string, number | null>;
const TROZO = 150;
const trozos = <T,>(xs: readonly T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const falla = (donde: string, e: string | null | undefined): never => { throw new Error(`aviso semanal: ${donde}: ${e ?? "error"}`); };

export async function planDelAvisoSemanal(admin: Admin, hoy: string): Promise<NotifSeed[]> {
  const semanas = semanasHasta(hoy);
  const inicio = semanas[0];
  const semana = semanaDelAviso(hoy);
  const finSemana = sabadoDe(semana);

  const [ajustes, gente, overrides, todos] = await Promise.all([
    admin.from("settings").select("order_type_rules").eq("id", 1).maybeSingle(),
    admin.from("profiles").select("id, full_name, role").in("role", ["driver", "warehouse"]).or(filtroActivos()),
    admin.from("kpi_goal_overrides").select("person_id, metric, goal"),
    admin.from("profiles").select("id, full_name"),
  ]);
  if (todos.error) falla("profiles", todos.error.message);
  // Todos los perfiles (también inactivos y de otros roles): las órdenes guardan el NOMBRE del chofer, y un nombre solo
  // se liga a una persona si es de UN solo perfil. Si dos se llaman igual, a ninguno se le manda nada (revisión de
  // seguridad: nunca las cifras de otro).
  const perfiles = ((todos.data ?? []) as { id: string; full_name: string | null }[]).map((p) => ({ id: p.id, full_name: p.full_name ?? "" })) as PersonaDeMarca[];
  const idDe = (nombre: string) => idDelChofer(nombre, perfiles);
  if (ajustes.error) falla("settings", ajustes.error.message);
  if (gente.error) falla("profiles", gente.error.message);
  const reglas = (ajustes.data?.order_type_rules ?? undefined) as OrderTypeRules | undefined;
  const personas: PersonaDelAviso[] = ((gente.data ?? []) as { id: string; full_name: string | null; role: string }[])
    .filter((p) => (p.full_name ?? "").trim())
    .map((p) => ({ id: p.id, full_name: p.full_name!.trim(), area: p.role === "driver" ? "driver" as const : "warehouse" as const }));
  // Sin la 378 no hay metas a mano: se sigue con las calculadas.
  const aMano = new Map(((overrides.error ? [] : overrides.data) ?? []).map((r: { person_id: string; metric: string; goal: number }) => [`${r.person_id}:${r.metric}`, Number(r.goal)] as const));

  // ---- Choferes: las 13 semanas, como 🎯 Mis metas.
  const choferes = personas.filter((p) => p.area === "driver");
  const seriesCh = new Map<string, Map<IdMetrica, Serie>>();
  let ordenes: Delivery[] = [];
  if (choferes.length) {
    const desdeOrdenes = shiftDateISO(inicio, -7);
    const [ords, turnos, incidentes] = await Promise.all([
      todasLasFilas<Delivery>((a, b) => admin.from("deliveries").select(COLUMNAS_DE_LA_LISTA_SIN_CONTEO).eq("is_training", false)
        .or(`delivery_date.gte.${desdeOrdenes},input_date.gte.${desdeOrdenes}`).order("id").range(a, b) as never, 60_000),
      todasLasFilas<DriverShift>((a, b) => admin.from("driver_shifts").select("*").gte("started_at", `${desdeOrdenes}T00:00:00Z`).order("id").range(a, b) as never),
      todasLasFilas<DriverIncident>((a, b) => admin.from("driver_incidents").select("*").gte("incident_date", desdeOrdenes).order("id").range(a, b) as never),
    ]);
    if (ords.error) falla("deliveries", ords.error);
    if (turnos.error) falla("driver_shifts", turnos.error);
    if (incidentes.error) falla("driver_incidents", incidentes.error);
    ordenes = ords.filas;
    const nombres = new Map(personas.map((p) => [p.id, p.full_name]));
    for (const s of semanas) {
      for (const k of kpisDeChoferes({ ordenes, turnos: turnos.filas, incidentes: incidentes.filas, nombrePorId: (id) => nombres.get(id), desde: s, hasta: sabadoDe(s), reglas, diaLocal: (ms) => diaEnTexas(new Date(ms)), idDe })) {
        const clave = k.choferId;
        if (!clave) continue;
        const ser = seriesCh.get(clave) ?? new Map<IdMetrica, Serie>();
        for (const [id, v] of Object.entries(cifrasDeChofer(k)) as [IdMetrica, number | null][]) { const m = ser.get(id) ?? new Map(); m.set(s, v); ser.set(id, m); }
        seriesCh.set(clave, ser);
      }
    }
  }

  // ---- Uso y Precisión de la app de la semana del aviso (reglas de /driver-kpis).
  let uso = new Map<string, UsoDeChofer>();
  if (choferes.length) {
    const evs = await todasLasFilas<EventoDeMarca>((a, b) => admin.from("order_events").select("id, delivery_id, kind, created_by, created_at")
      .in("kind", KINDS_DE_MARCA as string[]).gte("created_at", `${shiftDateISO(semana, -7)}T00:00:00Z`)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(a, b) as never, 40_000);
    if (evs.error) falla("order_events", evs.error);
    // El GPS: el mismo informe de «Reportes de choferes». Si no se puede leer, la precisión sale solo con «Llegué»
    // (igual que la pantalla mientras el GPS no carga): mejor un aviso que ninguno.
    let gps = null;
    const dias = await cargaDias({ supabase: admin, yo: { role: "admin", store: null, permissions: [] } as never, desde: semana, hasta: finSemana, todasLasTiendas: true }).catch(() => null);
    if (dias && !esErrorDeCarga(dias)) {
      const informes = dias.dias.map((d) => d.informe);
      gps = gpsDeLosInformes(informes, marcasPorOrden(informes));
    } else console.warn("[aviso semanal] sin GPS para la precisión");
    uso = usoDeLaApp({ ordenes, eventos: evs.filas, personas: perfiles, desde: semana, hasta: finSemana, gps });
  }
  const usoPorId = new Map([...uso.values()].filter((u) => !!u.choferId).map((u) => [u.choferId!, u]));

  // ---- Almacén: lo mismo que /api/kpi-metas/almacen, sin acotar a una persona.
  const almacenistas = personas.filter((p) => p.area === "warehouse");
  let seriesAl = new Map<string, Map<IdMetrica, Map<string, number | null>>>();
  if (almacenistas.length) {
    const desde = new Date(Date.parse(inicio + "T00:00:00Z") - 86_400_000).toISOString();
    const propios = await todasLasFilas<EventoDeAlmacen>((a, b) => admin.from("order_events").select("delivery_id, kind, created_by, created_at")
      .in("kind", ["ready", "fulfilling"]).gte("created_at", desde).order("created_at").range(a, b) as never);
    if (propios.error) falla("order_events almacén", propios.error);
    const ids = [...new Set(propios.filas.map((e) => e.delivery_id))];
    const recogidas: EventoDeAlmacen[] = [];
    const ords: OrdenDeAlmacen[] = [];
    for (const t of trozos(ids, TROZO)) {
      const [r, o] = await Promise.all([
        admin.from("order_events").select("delivery_id, kind, created_by, created_at").eq("kind", "picked_up").in("delivery_id", t),
        admin.from("deliveries").select("id, approved_at, created_at, actual_pallets, est_pallets, is_training").in("id", t),
      ]);
      if (r.error) falla("recogidas", r.error.message);
      if (o.error) falla("órdenes de almacén", o.error.message);
      recogidas.push(...((r.data ?? []) as EventoDeAlmacen[]).map((e) => ({ ...e, created_by: null })));
      for (const d of (o.data ?? []) as { id: string; approved_at: string | null; created_at: string | null; actual_pallets: number | null; est_pallets: number | null; is_training?: boolean | null }[]) {
        if (!d.is_training) ords.push({ id: d.id, approved_at: d.approved_at, created_at: d.created_at, pallets: palletsDeLaOrden(d) });
      }
    }
    const validas = new Set(ords.map((o) => o.id));
    seriesAl = seriesDeAlmacen([...propios.filas, ...recogidas].filter((e) => validas.has(e.delivery_id)), ords, diaEnTexas);
  }

  return planAvisoSemanal({
    personas, aMano, hoy,
    seriesDe: (p) => (p.area === "warehouse" ? seriesAl.get(p.id) : seriesCh.get(p.id)) ?? new Map(),
    usoDe: (p) => usoPorId.get(p.id),
  });
}

import "server-only";
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Delivery, DriverShift, NamedLocation } from "@/lib/types";
import type { OrderTypeRules } from "@/lib/required";
import type { AusenciaDeChofer } from "@/lib/cupo-del-dia";
import type { EventoDeMarca, PersonaDeMarca } from "@/lib/marcado-por";
import { COLUMNAS_DE_LA_LISTA_SIN_CONTEO } from "@/lib/columnas-de-la-lista";
import { KINDS_DE_MARCA } from "@/lib/kinds-de-marca";
import { estaDadoDeBaja } from "@/lib/baja";
import { todasLasFilas } from "@/lib/puntualidad";
import { cargaDias, esErrorDeCarga } from "@/lib/reportes-choferes/carga";
import { clienteDeServicioDeTracksolid } from "@/lib/tracksolid/almacen";
import { shiftDateISO, todayISO } from "@/lib/utils";
import { cifrasDelDerby, type CifraDelDerby } from "@/lib/derby-de-choferes";

// ============================================================
// La lectura del Derby, con la LLAVE DE SERVICIO: un chofer no puede leer las órdenes de otro (RLS), y así sigue. La ruta
// comprueba antes la sesión y el rol, y solo deja salir nombre, puntaje, nivel, puesto y los tres porcentajes.
//
// Lee lo mismo que /driver-kpis lee en el navegador. Si algo no se puede leer, LANZA: nunca un puntaje a medias (la
// pantalla de KPI tampoco lo enseña sin GPS), y un error no se guarda en la caché.
// ============================================================

export interface CalculoDelDerby { desde: string; hasta: string; cifras: CifraDelDerby[]; calculado: string; parcial: boolean }

const TROZO = 150;
const falla = (donde: string, e: unknown): never => { throw new Error(`derby: ${donde}: ${String(e ?? "error")}`); };

export async function calculaDerby(db: SupabaseClient, desde: string, hasta: string): Promise<CalculoDelDerby> {
  const manana = shiftDateISO(hasta, 1);
  const [ajustes, gente, ords, turnos, libres, dias] = await Promise.all([
    db.from("settings").select("order_type_rules, stores").eq("id", 1).maybeSingle(),
    db.from("profiles").select("id, full_name, role, left_at"),
    // Las del rango, con el mismo «día» de los KPI: entrega; si no hay, captura; si no, creación.
    todasLasFilas<Delivery>((a, b) => db.from("deliveries").select(COLUMNAS_DE_LA_LISTA_SIN_CONTEO).eq("is_training", false).not("assigned_driver", "is", null)
      .or(`and(delivery_date.gte.${desde},delivery_date.lte.${hasta}),and(delivery_date.is.null,input_date.gte.${desde},input_date.lte.${hasta}),and(delivery_date.is.null,input_date.is.null,created_at.gte.${desde}T00:00:00Z,created_at.lt.${manana}T00:00:00Z)`)
      .order("id").range(a, b) as never),
    todasLasFilas<DriverShift>((a, b) => db.from("driver_shifts").select("*").gte("started_at", `${shiftDateISO(desde, -1)}T00:00:00Z`)
      .lt("started_at", `${shiftDateISO(hasta, 2)}T00:00:00Z`).order("id").range(a, b) as never),
    db.schema("clockin").from("time_off_requests").select("employee_id, type, status, start_date, end_date").eq("status", "approved").lte("start_date", hasta).gte("end_date", desde),
    cargaDias({ supabase: db, yo: { role: "admin", store: null, permissions: [] } as never, desde, hasta }),
  ]);
  if (ajustes.error || !ajustes.data) falla("settings", ajustes.error?.message);
  if (gente.error) falla("profiles", gente.error.message);
  if (libres.error) falla("time_off_requests", libres.error.message);
  if (esErrorDeCarga(dias)) return falla("gps", dias.error);
  for (const [nombre, r] of [["deliveries", ords], ["driver_shifts", turnos]] as const) {
    if (r.error || r.cortado) falla(nombre, r.error ?? "demasiadas filas");
  }
  // Los eventos, solo los de esas órdenes (por `delivery_id`, que tiene índice): la pantalla lee los de todas y usa estos
  // mismos. Desde una semana antes, como ella: una orden se recoge a veces el día antes de su fecha.
  const eventos: EventoDeMarca[] = [];
  for (let i = 0; i < ords.filas.length; i += TROZO) {
    const ids = ords.filas.slice(i, i + TROZO).map((d) => d.id);
    const r = await todasLasFilas<EventoDeMarca>((a, b) => db.from("order_events").select("id, delivery_id, kind, created_by, created_at")
      .in("delivery_id", ids).in("kind", KINDS_DE_MARCA as string[]).gte("created_at", `${shiftDateISO(desde, -7)}T00:00:00Z`)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(a, b) as never);
    if (r.error || r.cortado) falla("order_events", r.error ?? "demasiadas filas");
    eventos.push(...r.filas);
  }
  const perfiles = ((gente.data ?? []) as { id: string; full_name: string | null; role: string; left_at: string | null }[]).map((p) => ({ ...p, full_name: p.full_name ?? "" }));
  const cifras = cifrasDelDerby({
    choferes: perfiles.filter((p) => p.role === "driver" && p.full_name.trim() && !estaDadoDeBaja(p.left_at)),
    personas: perfiles as unknown as PersonaDeMarca[],
    ordenes: ords.filas, turnos: turnos.filas, eventos, informes: dias.dias.map((d) => d.informe),
    ausencias: (libres.data ?? []) as AusenciaDeChofer[],
    reglas: (ajustes.data?.order_type_rules ?? undefined) as OrderTypeRules | undefined,
    tiendas: (ajustes.data?.stores ?? []) as NamedLocation[],
    desde, hasta,
  });
  return { desde, hasta, cifras, calculado: new Date().toISOString(), parcial: dias.avisos.camionesPendientes > 0 || dias.avisos.rastroCortado };
}

/** Lo que dura un cálculo. El rastro de los camiones de hoy se refresca cada 10 min: antes de eso el puntaje casi no cambia. */
export const MINUTOS_DE_CACHE = 10;
/** El mes pasado ya no se mueve: como mucho una vez por hora. */
export const MINUTOS_DE_CACHE_CERRADO = 60;
const enCurso = new Map<string, Promise<CalculoDelDerby>>();

/**
 * El cálculo, compartido por todos (la caché de datos de Next vive fuera de la instancia). Tarda unos 25 s, así que quien
 * llega con lo guardado ya caducado recibe eso AL MOMENTO, con su hora y `actualizando`, y el nuevo se calcula detrás. Solo
 * espera el primero de cada periodo. La clave es el rango y su primer día, no el último: si no, el primero de cada mañana
 * esperaría siempre. Varios a la vez hacen un solo cálculo por instancia.
 */
export async function derbyConCache(rango: string, desde: string, hasta: string): Promise<CalculoDelDerby & { actualizando: boolean }> {
  const minutos = hasta < todayISO() ? MINUTOS_DE_CACHE_CERRADO : MINUTOS_DE_CACHE;
  const clave = `${rango}|${desde}`;
  const calcula = () => {
    const ya = enCurso.get(clave);
    if (ya) return ya;
    // Cliente sin cookies: dentro de `unstable_cache` no se puede leer la petición (`createAdminClient` la lee).
    const p = calculaDerby(clienteDeServicioDeTracksolid(), desde, hasta).finally(() => { enCurso.delete(clave); });
    enCurso.set(clave, p);
    return p;
  };
  const c = await unstable_cache(calcula, ["driver-derby", clave], { revalidate: minutos * 60 })();
  return { ...c, actualizando: Date.now() - Date.parse(c.calculado) > minutos * 60_000 };
}

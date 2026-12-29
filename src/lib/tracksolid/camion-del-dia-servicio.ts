import type { SupabaseClient } from "@supabase/supabase-js";
import { duenoRuta, type CamionDeUnDia, type CamionHabitual } from "./camion-del-dia";

// ============================================================
// Lo que la ruta `/api/tracksolid/assignments` lee de la base para saber qué camión lleva cada chofer un día
// (D-903). Solo servidor, con la llave de servicio: ni `tracksolid_devices` (257), ni `truck_day_assignments`
// (261), ni `truck_day_route_assignments` (472, los de las rutas temporales) tienen políticas.
// ============================================================

export type EnlaceConNombre = CamionHabitual & { device_name: string | null };

/** Postgres «la tabla no existe» y PostgREST «no la conozco»: la base todavía no tiene la 261. */
export const TABLA_DE_RUTAS = "truck_day_route_assignments";
const SIN_TABLA = new Set(["42P01", "PGRST205", "PGRST204"]);

export type LecturaDelDia = {
  habituales: EnlaceConNombre[];
  delDia: CamionDeUnDia[];
  /** `false`: la base aún no tiene la 261. Los camiones habituales siguen valiendo; lo de cada día no se ofrece. */
  hayTablaDelDia: boolean;
  /** `false`: la base aún no tiene la 472. Una ruta temporal no puede llevar camión y no se ofrece. */
  hayTablaDeRutas: boolean;
};
export const faltaLaTabla = (error: { code?: string } | null): boolean => !!error && SIN_TABLA.has(String(error.code ?? ""));

/** Las filas de la 472 en la forma de la 261: la ruta temporal es el dueño. */
export const comoDueno = (filas: readonly { route: string; imei: string }[]): CamionDeUnDia[] => filas.map((f) => ({ driver_id: duenoRuta(f.route), imei: f.imei }));

/** Los enlaces habituales y las excepciones de ese día. Un fallo de lectura que NO sea «falta la tabla» se lanza. */
export async function leeCamionesDelDia(db: SupabaseClient, fecha: string): Promise<LecturaDelDia> {
  const [enlaces, dia, rutas] = await Promise.all([
    db.from("tracksolid_devices").select("imei, driver_id, device_name"),
    db.from("truck_day_assignments").select("driver_id, imei").eq("day", fecha),
    db.from(TABLA_DE_RUTAS).select("route, imei").eq("day", fecha),
  ]);
  if (enlaces.error) throw new Error("tracksolid_devices");
  const habituales = (enlaces.data ?? []) as EnlaceConNombre[];
  if (dia.error) {
    if (faltaLaTabla(dia.error)) return { habituales, delDia: [], hayTablaDelDia: false, hayTablaDeRutas: false };
    throw new Error("truck_day_assignments");
  }
  const delDia = (dia.data ?? []) as CamionDeUnDia[];
  if (rutas.error) {
    if (faltaLaTabla(rutas.error)) return { habituales, delDia, hayTablaDelDia: true, hayTablaDeRutas: false };
    throw new Error(TABLA_DE_RUTAS); // no se calla: un camión ocupado saldría como libre
  }
  return { habituales, delDia: [...delDia, ...comoDueno((rutas.data ?? []) as { route: string; imei: string }[])], hayTablaDelDia: true, hayTablaDeRutas: true };
}

/** Las rutas temporales que existen ahora (`settings.route_buckets`). */
export async function leeRutasTemporales(db: SupabaseClient): Promise<string[]> {
  const { data, error } = await db.from("settings").select("route_buckets").eq("id", 1).maybeSingle();
  if (error) throw new Error("settings");
  return ((data as { route_buckets?: string[] | null } | null)?.route_buckets) ?? [];
}

/** El camión sigue a la ruta que cambió de nombre, en todas las fechas (como sus órdenes). */
export async function renombraCamionesDeRuta(db: SupabaseClient, de: string, a: string): Promise<{ error: { code?: string } | null }> {
  const suyas = await db.from(TABLA_DE_RUTAS).select("day").eq("route", de);
  if (suyas.error) return { error: suyas.error };
  const dias = ((suyas.data ?? []) as { day: string }[]).map((f) => f.day);
  if (!dias.length) return { error: null };
  // Con el nombre nuevo solo pueden quedar restos de una ruta que ya no existe: en esos días manda la que se renombra.
  const restos = await db.from(TABLA_DE_RUTAS).delete().eq("route", a).in("day", dias);
  if (restos.error) return { error: restos.error };
  const r = await db.from(TABLA_DE_RUTAS).update({ route: a }).eq("route", de);
  return { error: r.error };
}

/**
 * Suelta el camión de una ruta: el del día pedido y, si la ruta ya no existe, también los de hoy en adelante, para que no
 * quede ocupado por un nombre que nadie ve. Lo de días pasados se queda: dice quién llevó el camión ese día, y sin ello los
 * reportes le cargarían ese recorrido a su chofer habitual.
 */
export async function sueltaCamionesDeRuta(db: SupabaseClient, ruta: string, fecha: string, hoy: string, existe: boolean): Promise<{ error: { code?: string } | null }> {
  const delDia = await db.from(TABLA_DE_RUTAS).delete().eq("route", ruta).eq("day", fecha);
  if (delDia.error || existe) return { error: delDia.error };
  const r = await db.from(TABLA_DE_RUTAS).delete().eq("route", ruta).gte("day", hoy);
  return { error: r.error };
}

/** Los choferes (perfiles con rol de chofer), por id. */
export async function leeChoferes(db: SupabaseClient): Promise<Map<string, string>> {
  const { data, error } = await db.from("profiles").select("id, full_name").eq("role", "driver");
  if (error) throw new Error("profiles");
  return new Map(((data ?? []) as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]));
}

/** Quién tiene el turno abierto ahora. Si no se puede leer, nadie: sin turno no se enseña el camión de nadie. */
export async function leeChoferesEnTurno(db: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await db.from("driver_shifts").select("driver_id").is("ended_at", null);
  if (error) return new Set();
  return new Set(((data ?? []) as { driver_id: string }[]).map((s) => s.driver_id));
}

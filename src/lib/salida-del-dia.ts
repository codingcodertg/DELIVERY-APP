import type { Profile } from "./types";

/**
 * A qué hora SALE cada chofer, UN día concreto (migración 360, `driver_day_start_times`).
 *
 * El dueño, 2026-11-30: «dame la opción para cambiar el start time del driver, just for that day». Hasta aquí la ruta de
 * cada chofer salía de la base a las 08:00 (`DAY_START_MIN`) o a la entrada de su turno (Ajustes → Rutas). Ahora el
 * gerente de logística (o el admin) la cambia para UN chofer y UN día desde su ruta en el Gestor (la fila «Base: salida»).
 * Los demás días y los demás choferes siguen como siempre.
 *
 * **Qué manda**: la hora elegida para ese día > la entrada de su turno > las 08:00.
 *
 * Mismo modelo que `base-del-dia.ts` (166): una fila por (día, chofer); sin fila, lo de siempre; volver a lo de siempre es
 * BORRAR la fila. Sin la tabla (la 360 sin aplicar), todo como siempre y el control lo dice.
 */

export const TABLA_DE_SALIDAS_DEL_DIA = "driver_day_start_times";

/** La hora elegida para cada chofer de un día, en minutos desde la medianoche, por el ID del chofer (`profiles.id`). */
export type SalidasDelDia = Readonly<Record<string, number>>;

export type OrigenDeLaHora = "dia" | "turno" | "defecto";

/** ¿Son minutos de un día válidos para salir (00:00–23:59, enteros)? */
export const esMinutoValido = (m: unknown): m is number => typeof m === "number" && Number.isInteger(m) && m >= 0 && m < 24 * 60;

/** QUÉ MANDA para un chofer y un día: lo elegido ese día > su turno > el valor por defecto (las 08:00). */
export function horaDeSalida(a: { delDia?: number | null; turno?: number | null; defecto: number }): { min: number; origen: OrigenDeLaHora } {
  if (esMinutoValido(a.delDia)) return { min: a.delDia, origen: "dia" };
  if (esMinutoValido(a.turno)) return { min: a.turno, origen: "turno" };
  return { min: a.defecto, origen: "defecto" };
}

/** «06:30» → 390. Acepta «6:30» y «06:30:00» (lo que da un `<input type="time">`). Otra cosa, `null`. */
export function minutosDeTexto(hhmm: string | null | undefined): number | null {
  const m = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*$/.exec(hhmm ?? "");
  if (!m) return null;
  const h = Number(m[1]), mm = Number(m[2]);
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

/** 390 → «06:30» (lo que pide un `<input type="time">`). */
export function textoDeMinutos(min: number): string {
  const t = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** Lo que queda guardado tras elegir una hora: la misma que la de siempre (turno o 08:00) es «lo de siempre» → `null` (se borra). */
export function salidaTrasElCambio(nueva: number | null, deSiempre: number): number | null {
  return esMinutoValido(nueva) && nueva !== deSiempre ? nueva : null;
}

/** Lo elegido del día (por id) → por NOMBRE del chofer, que es como el Gestor nombra las rutas. */
export function salidasPorNombreDelDia(salidas: SalidasDelDia, usuarios: readonly Pick<Profile, "id" | "full_name">[]): Map<string, number> {
  const nombreDe = new Map(usuarios.map((u) => [u.id, (u.full_name ?? "").trim()]));
  const m = new Map<string, number>();
  for (const [id, min] of Object.entries(salidas)) { const n = nombreDe.get(id); if (n && esMinutoValido(min)) m.set(n, min); }
  return m;
}

// ---------------------------------------------------------------------------------------------------------------------
// La base de datos: `public.driver_day_start_times` (360). Sin la tabla, todo como siempre.

interface ErrorDeLaBase { code?: string | null; message?: string | null }
type Respuesta<T> = PromiseLike<{ data: T | null; error: ErrorDeLaBase | null }>;
export interface FilaDeSalidaDelDia { plan_date: string; driver_id: string; start_min: number }

export interface ClienteDeSalidasDelDia {
  from(tabla: string): {
    select(columnas: string): { eq(col: string, v: string): Respuesta<FilaDeSalidaDelDia[]> };
    upsert(fila: FilaDeSalidaDelDia, opciones: { onConflict: string }): Respuesta<unknown>;
    delete(): { eq(col: string, v: string): { eq(col: string, v: string): Respuesta<unknown> } };
  };
}

/** ¿El fallo es que la tabla no existe (la 360 sin aplicar)? PostgREST: `PGRST205`; Postgres: `42P01`. */
export function faltaLaTablaDeSalidas(e: ErrorDeLaBase | null | undefined): boolean {
  if (!e) return false;
  if (e.code === "PGRST205" || e.code === "42P01") return true;
  const m = String(e.message ?? "");
  return m.includes(TABLA_DE_SALIDAS_DEL_DIA) && /could not find the table|does not exist/i.test(m);
}

export function salidasDeFilas(filas: readonly FilaDeSalidaDelDia[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of filas) if (f.driver_id && esMinutoValido(f.start_min)) out[f.driver_id] = f.start_min;
  return out;
}

export type SalidasLeidas = { fuente: "base"; salidas: Record<string, number> } | { fuente: "sin_tabla" } | { fuente: "error"; detalle: string };

export async function leeSalidasDelDia(cliente: ClienteDeSalidasDelDia, fecha: string): Promise<SalidasLeidas> {
  try {
    const { data, error } = await cliente.from(TABLA_DE_SALIDAS_DEL_DIA).select("plan_date, driver_id, start_min").eq("plan_date", fecha);
    if (error) return faltaLaTablaDeSalidas(error) ? { fuente: "sin_tabla" } : { fuente: "error", detalle: error.message ?? String(error.code ?? "error") };
    return { fuente: "base", salidas: salidasDeFilas(data ?? []) };
  } catch (e) {
    return { fuente: "error", detalle: e instanceof Error ? e.message : String(e) };
  }
}

/** Guarda la hora de un chofer un día (`salidaTrasElCambio` ya limpia): con hora, la fila; con `null`, la borra. */
export async function guardaSalidaDelDia(
  cliente: ClienteDeSalidasDelDia, fecha: string, choferId: string, min: number | null,
): Promise<{ ok: true } | { ok: false; faltaLaTabla: boolean; detalle: string }> {
  try {
    const { error } = min != null
      ? await cliente.from(TABLA_DE_SALIDAS_DEL_DIA).upsert({ plan_date: fecha, driver_id: choferId, start_min: min }, { onConflict: "plan_date,driver_id" })
      : await cliente.from(TABLA_DE_SALIDAS_DEL_DIA).delete().eq("plan_date", fecha).eq("driver_id", choferId);
    if (!error) return { ok: true };
    return { ok: false, faltaLaTabla: faltaLaTablaDeSalidas(error), detalle: error.message ?? String(error.code ?? "error") };
  } catch (e) {
    return { ok: false, faltaLaTabla: false, detalle: e instanceof Error ? e.message : String(e) };
  }
}

import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

// D-1217: la nómina sigue a Recursos Humanos (help 0fb0f505, Roberto: «employees are not updated. It shows ex employees
// and not new/all employees»). La lista salía solo de quien tenía ficha de Time Tracker (`clockin.employee_settings`), que
// nadie creaba ni daba de baja: faltaban 23 empleados con usuario y seguía una persona de baja desde hacía semanas.

export interface EmpleadoDeRH { profile_id: string | null; date_left: string | null; store: string | null }
export interface TiendaDelFichaje { id: string; name: string }

/** La tienda de fichaje que corresponde al texto de RH («RDZ Pharr», «Pharr», «RDZ Mission» → Palmhurst). */
export function tiendaDeRH(texto: string | null, tiendas: readonly TiendaDelFichaje[]): string | null {
  const t = (texto ?? "").trim().toLowerCase().replace(/^rdz\s+/, "");
  if (!t) return null;
  const s = tiendas.find((x) => x.name.toLowerCase() === t || (t.includes("mission") && x.name.toLowerCase().startsWith("palmhurst")));
  return s?.id ?? null;
}

/** ¿Sale esta persona en la nómina de la semana que empieza `inicio`? Con ficha de RH: si no se había ido antes de esa
 *  semana (una baja a mitad de semana cobra esa semana). Sin ficha de RH: lo que diga Time Tracker (`active`). */
export function saleEnLaNomina(p: { id: string; active: boolean }, rh: ReadonlyMap<string, EmpleadoDeRH>, inicio: string): boolean {
  const f = rh.get(p.id);
  if (!f) return p.active;
  return !f.date_left || f.date_left >= inicio;
}

/**
 * La gente de la nómina de una semana: la MISMA regla en la pantalla, el CSV y el Excel. Cada sitio enseña de esta lista
 * solo a quien tiene fichajes. Si no hay fichas de RH que leer (`rh` vacío) no se quita a nadie: es mejor que salga alguien
 * de más con sus horas que dejar a una persona sin cobrar.
 */
export function genteDeLaNomina<T extends { id: string; active: boolean | null }>(lista: readonly T[], rh: ReadonlyMap<string, EmpleadoDeRH>, inicio: string): T[] {
  return rh.size ? lista.filter((p) => saleEnLaNomina({ id: p.id, active: p.active === true }, rh, inicio)) : [...lista];
}

/** Las fechas de salida de RH, SOLO lectura (exportar, o un gerente que mira). Vacío si no se pueden leer. */
export async function fechasDeRH(): Promise<Map<string, EmpleadoDeRH>> {
  try {
    const { data } = await createAdminClient().schema("recruiting").from("employee_files").select("profile_id, date_left, store");
    return new Map(((data ?? []) as EmpleadoDeRH[]).filter((f) => f.profile_id).map((f) => [f.profile_id as string, f]));
  } catch {
    return new Map();
  }
}

/** Las fichas que faltan: empleados de RH sin baja, con usuario, que aún no tienen ficha de Time Tracker. */
export function fichasQueFaltan(rh: readonly EmpleadoDeRH[], conFicha: ReadonlySet<string>, tiendas: readonly TiendaDelFichaje[], companyId: string) {
  return rh
    .filter((f) => f.profile_id && !f.date_left && !conFicha.has(f.profile_id))
    .map((f) => ({ id: f.profile_id as string, company_id: companyId, store_id: tiendaDeRH(f.store, tiendas), active: true }));
}

/**
 * Pone las fichas de Time Tracker al día con RH (crea las que faltan, apaga las de quien tiene fecha de salida) y devuelve
 * las fechas de salida por persona. Con la llave de servicio: quien llama ya comprobó que es dueño/admin de la nómina.
 * Si algo falla, devuelve un mapa vacío y la nómina se pinta como antes.
 */
export async function sincronizaConRH(companyId: string | null): Promise<Map<string, EmpleadoDeRH>> {
  const mapa = new Map<string, EmpleadoDeRH>();
  try {
    const admin = createAdminClient();
    const [{ data: rh, error }, { data: fichas }, { data: tiendas }] = await Promise.all([
      admin.schema("recruiting").from("employee_files").select("profile_id, date_left, store"),
      admin.schema("clockin").from("employee_settings").select("id, active"),
      admin.schema("clockin").from("job_sites").select("id, name"),
    ]);
    if (error || !rh) return mapa;
    for (const f of rh as EmpleadoDeRH[]) if (f.profile_id) mapa.set(f.profile_id, f);
    if (!companyId) return mapa;
    const conFicha = new Set((fichas ?? []).map((x) => x.id as string));
    const nuevas = fichasQueFaltan(rh as EmpleadoDeRH[], conFicha, (tiendas ?? []) as TiendaDelFichaje[], companyId);
    if (nuevas.length) await admin.schema("clockin").from("employee_settings").upsert(nuevas, { onConflict: "id", ignoreDuplicates: true });
    const bajas = (fichas ?? []).filter((x) => x.active && mapa.get(x.id as string)?.date_left).map((x) => x.id as string);
    if (bajas.length) await admin.schema("clockin").from("employee_settings").update({ active: false }).in("id", bajas);
  } catch {
    // Sin llave o sin red: la nómina sigue con lo que hay.
  }
  return mapa;
}

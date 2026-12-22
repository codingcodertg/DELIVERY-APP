import { extremosDelChofer, leeBasesDelDia, type ClienteDeBasesDelDia } from "@/lib/base-del-dia";
import { corteDelGps, MARGEN_ANTES_DE_LAS_SEIS_MIN, seisDelDia, topeDelDia, type CorteDelGps, type PuntoDelChofer } from "@/lib/corte-del-gps";
import type { NamedLocation } from "@/lib/types";
import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================
// El corte del GPS (`corte-del-gps.ts`) con los datos de la base. Solo lee, y solo se llama para puntos de 6 a 7 PM.
//
// La tienda la decide el servidor y no el teléfono: un chofer no puede leer `driver_settings` (128). Se recuerda por chofer y
// día. Si algo no se puede leer, no hay tienda y queda solo el corte de las 7.
// ============================================================

type Pin = { lat: number; lng: number };
const TIENDA_MS = 10 * 60_000, FALLO_MS = 60_000, PUNTOS_MS = 30_000;
interface Recuerdo { tienda: Pin | null; tiendaHasta: number; puntos: PuntoDelChofer[]; puntosHasta: number; corte: CorteDelGps | null }
const RECUERDO = new Map<string, Recuerdo>();

/** El pin de la tienda donde termina ese día: la misma regla que el Gestor (`extremosDelChofer`). `undefined` = no se pudo leer. */
async function tiendaDondeTermina(db: SupabaseClient, driverId: string, dia: string): Promise<Pin | null | undefined> {
  const [ajustes, perfil, tiendas, bases] = await Promise.all([
    db.from("driver_settings").select("base_store, returns_to_base").eq("profile_id", driverId).maybeSingle(),
    db.from("profiles").select("store").eq("id", driverId).maybeSingle(),
    db.from("settings").select("stores").eq("id", 1).maybeSingle(),
    leeBasesDelDia(db as unknown as ClienteDeBasesDelDia, dia),
  ]);
  if (ajustes.error || perfil.error || tiendas.error || bases.fuente === "error") return undefined;
  const e = extremosDelChofer({
    delDia: bases.fuente === "base" ? bases.bases[driverId] : null,
    deAjustes: ajustes.data?.base_store as string | null | undefined, dePerfil: perfil.data?.store as string | null | undefined,
    vuelve: (ajustes.data?.returns_to_base as boolean | null | undefined) ?? true, tiendas: (tiendas.data?.stores ?? []) as NamedLocation[],
  });
  // Un chofer que «no vuelve a base» no tiene fin de ruta, pero si llega a su tienda, llegó.
  const t = (e.fin ?? e.base)?.tienda;
  return t && t.lat != null && t.lng != null ? { lat: t.lat, lng: t.lng } : null;
}

/** El corte de ese chofer ese día, contando también los puntos que acaban de llegar (`nuevos`). Nunca lanza. */
export async function corteDelChofer(db: SupabaseClient, driverId: string, dia: string, ahora: number, nuevos: readonly PuntoDelChofer[] = []): Promise<CorteDelGps> {
  const clave = `${driverId}|${dia}`;
  let r = RECUERDO.get(clave);
  if (r?.corte) return r.corte;
  if (!r) {
    if (RECUERDO.size > 200) RECUERDO.clear();
    r = { tienda: null, tiendaHasta: 0, puntos: [], puntosHasta: 0, corte: null };
    RECUERDO.set(clave, r);
  }
  try {
    if (r.tiendaHasta <= ahora) {
      const t = await tiendaDondeTermina(db, driverId, dia);
      r.tienda = t ?? null;
      r.tiendaHasta = ahora + (t === undefined ? FALLO_MS : TIENDA_MS);
    }
    if (r.tienda && r.puntosHasta <= ahora) {
      const { data, error } = await db.from("driver_locations").select("recorded_at, lat, lng, accuracy_m").eq("driver_id", driverId)
        .gte("recorded_at", new Date(seisDelDia(dia) - MARGEN_ANTES_DE_LAS_SEIS_MIN * 60_000).toISOString())
        .lt("recorded_at", new Date(topeDelDia(dia)).toISOString())
        .order("recorded_at", { ascending: true }).limit(1000);
      if (!error && data) r.puntos = data as PuntoDelChofer[];
      r.puntosHasta = ahora + PUNTOS_MS;
    }
  } catch { r.tiendaHasta = Math.max(r.tiendaHasta, ahora + FALLO_MS); }
  if (nuevos.length && r.tienda) r.puntos = [...r.puntos, ...nuevos];
  const corte = corteDelGps({ dia, tienda: r.tienda, puntos: r.puntos });
  // El de la tienda ya no cambia ese día. El de las 7 es «todavía no llegó»: se vuelve a mirar.
  if (corte.motivo === "tienda") r.corte = corte;
  return corte;
}

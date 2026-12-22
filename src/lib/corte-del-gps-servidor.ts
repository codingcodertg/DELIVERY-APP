import { extremosDelChofer, leeBasesDelDia, type ClienteDeBasesDelDia } from "@/lib/base-del-dia";
import { corteAntesDelCambio, corteDelGps, MARGEN_ANTES_DE_LAS_SEIS_MIN, seisDelDia, topeDelDia, type CorteDelGps, type PuntoDelChofer } from "@/lib/corte-del-gps";
import { guardaAcotado } from "@/lib/mapa-acotado";
import type { NamedLocation } from "@/lib/types";
import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================
// El corte del GPS (`corte-del-gps.ts`) con los datos de la base. Solo lee, y solo se llama para puntos de 6 a 7 PM.
//
// La tienda la decide el servidor y no el teléfono: un chofer no puede leer `driver_settings` (128). Se recuerda por chofer y
// día. Si algo no se puede leer, no hay tienda y queda solo el corte de las 7.
//
// El recuerdo es de cada proceso y está acotado: MAX_RECUERDOS chofer-día, cada uno con lo último que se leyó (MAX_PUNTOS), sin
// ir sumando lo que llega. Olvidarlo no enciende nada: la ingesta guardó los puntos hasta el que confirma la llegada, y con
// ellos un proceso nuevo vuelve a sacar el mismo corte.
// ============================================================

type Pin = { lat: number; lng: number };
const TIENDA_MS = 10 * 60_000, FALLO_MS = 60_000, PUNTOS_MS = 30_000;
interface Recuerdo { tienda: Pin | null; tiendas: Pin[]; tiendaHasta: number; puntos: PuntoDelChofer[]; puntosHasta: number; corte: CorteDelGps | null }
const RECUERDO = new Map<string, Recuerdo>();
export const MAX_RECUERDOS = 60, MAX_PUNTOS = 1000;
/** Para las pruebas: cuántos chofer-día y cuántos puntos hay recordados. */
export const tamanoDelRecuerdo = () => ({ entradas: RECUERDO.size, puntos: [...RECUERDO.values()].reduce((s, r) => s + r.puntos.length, 0) });

/** El pin de la tienda donde termina ese día (la misma regla que el Gestor, `extremosDelChofer`) y los de todas. `undefined` = no se pudo leer. */
async function tiendaDondeTermina(db: SupabaseClient, driverId: string, dia: string): Promise<{ suya: Pin | null; todas: Pin[] } | undefined> {
  const [ajustes, perfil, tiendas, bases] = await Promise.all([
    db.from("driver_settings").select("base_store, returns_to_base").eq("profile_id", driverId).maybeSingle(),
    db.from("profiles").select("store").eq("id", driverId).maybeSingle(),
    db.from("settings").select("stores").eq("id", 1).maybeSingle(),
    leeBasesDelDia(db as unknown as ClienteDeBasesDelDia, dia),
  ]);
  if (ajustes.error || perfil.error || tiendas.error || bases.fuente === "error") return undefined;
  const lista = (tiendas.data?.stores ?? []) as NamedLocation[];
  const e = extremosDelChofer({
    delDia: bases.fuente === "base" ? bases.bases[driverId] : null,
    deAjustes: ajustes.data?.base_store as string | null | undefined, dePerfil: perfil.data?.store as string | null | undefined,
    vuelve: (ajustes.data?.returns_to_base as boolean | null | undefined) ?? true, tiendas: lista,
  });
  // Un chofer que «no vuelve a base» no tiene fin de ruta, pero si llega a su tienda, llegó.
  const t = (e.fin ?? e.base)?.tienda;
  const pin = (s: NamedLocation | undefined): Pin | null => (s && s.lat != null && s.lng != null ? { lat: s.lat, lng: s.lng } : null);
  return { suya: pin(t), todas: lista.map(pin).filter((x): x is Pin => !!x) };
}

/** Cuándo tocó la oficina su base por última vez (ms), la de ese día o la de Ajustes. Volver a «lo de siempre» borra la fila del día y no deja huella. */
async function baseCambiada(db: SupabaseClient, driverId: string, dia: string): Promise<number> {
  const [deEseDia, ajustes] = await Promise.all([
    db.from("driver_day_bases").select("set_at").eq("plan_date", dia).eq("driver_id", driverId).maybeSingle(),
    db.from("driver_settings").select("updated_at").eq("profile_id", driverId).maybeSingle(),
  ]);
  return Math.max(Date.parse(String(deEseDia.data?.set_at)) || 0, Date.parse(String(ajustes.data?.updated_at)) || 0);
}

/** El corte de ese chofer ese día, contando también los puntos que acaban de llegar (`nuevos`). Nunca lanza. */
export async function corteDelChofer(db: SupabaseClient, driverId: string, dia: string, ahora: number, nuevos: readonly PuntoDelChofer[] = []): Promise<CorteDelGps> {
  const clave = `${driverId}|${dia}`;
  let r = RECUERDO.get(clave);
  if (r?.corte) return r.corte;
  if (!r) {
    r = { tienda: null, tiendas: [], tiendaHasta: 0, puntos: [], puntosHasta: 0, corte: null };
    guardaAcotado(RECUERDO, clave, r, MAX_RECUERDOS);
  }
  try {
    if (r.tiendaHasta <= ahora) {
      const t = await tiendaDondeTermina(db, driverId, dia);
      r.tienda = t?.suya ?? null;
      r.tiendas = t?.todas ?? [];
      r.tiendaHasta = ahora + (t === undefined ? FALLO_MS : TIENDA_MS);
    }
    if ((r.tienda || r.tiendas.length) && r.puntosHasta <= ahora) {
      const { data, error } = await db.from("driver_locations").select("recorded_at, lat, lng, accuracy_m").eq("driver_id", driverId)
        .gte("recorded_at", new Date(seisDelDia(dia) - MARGEN_ANTES_DE_LAS_SEIS_MIN * 60_000).toISOString())
        .lt("recorded_at", new Date(topeDelDia(dia)).toISOString())
        // Los ÚLTIMOS: lo guardado acaba en el punto que confirma la llegada, y ese es el que no puede faltar.
        .order("recorded_at", { ascending: false }).limit(MAX_PUNTOS);
      if (!error && data) r.puntos = (data as PuntoDelChofer[]).slice(0, MAX_PUNTOS);
      r.puntosHasta = ahora + PUNTOS_MS;
      // ¿Ya estaba apagado y le cambiaron la tienda después? Se pregunta cuándo fue el cambio solo si lo guardado acaba en una llegada.
      const { tiendas, puntos } = r;
      const antes = (cambiada: number) => corteAntesDelCambio({ dia, tiendas, guardados: puntos, cambiada });
      if (antes(Infinity) && corteDelGps({ dia, tienda: r.tienda, puntos }).motivo !== "tienda") {
        const c = antes(await baseCambiada(db, driverId, dia));
        if (c) { r.corte = c; r.puntos = []; return c; }
      }
    }
  } catch { r.tiendaHasta = Math.max(r.tiendaHasta, ahora + FALLO_MS); }
  const corte = corteDelGps({ dia, tienda: r.tienda, puntos: [...r.puntos, ...nuevos] });
  // El de la tienda ya no cambia ese día (y los puntos sobran). El de las 7 es «todavía no llegó»: se vuelve a mirar.
  if (corte.motivo === "tienda") { r.corte = corte; r.puntos = []; }
  return corte;
}

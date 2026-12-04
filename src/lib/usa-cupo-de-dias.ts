"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  choferesDelDia, estadoDelDia, masDias, ordenesQueQuedan, usadoDelDia,
  type AusenciaDeChofer, type EstadoDelDia, type FilaParaCupo, type PerfilDeChofer,
} from "@/lib/cupo-del-dia";
import { condadoDeOrden, condadoDeTienda, type Condado } from "@/lib/condado";

/**
 * Lectura y escritura del calendario de choferes (migración 362) y el cupo de un rango de días.
 * En la base: `cupo_de_dias` (security definer: ventas no ve las órdenes de los demás). En el demo
 * (NEXT_PUBLIC_LOCAL_MODE) el calendario vive en este navegador y la cuenta se hace aquí con `cupo-del-dia`.
 * Si la base todavía no tiene la migración, devuelve null y la pantalla no enseña el cupo (no bloquea a ciegas).
 */
export const CUPO_LOCAL = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

export type Calendario = {
  semana: { dow: number; driver_id: string }[];
  excepciones: { day: string; driver_id: string; works: boolean }[];
  cerrados: { day: string; reason: string | null }[];
  topes: { driver_id: string; max_orders: number; max_miles: number }[];
};
/** `tienda` = su tienda base (o la del perfil): decide su condado en el demo (375). En la base lo decide `condado_del_chofer`. */
export type ChoferDelCalendario = { id: string; nombre: string; tienda?: string | null };
/** Cupo de un solo condado (375): sus choferes y sus órdenes. Sin él, toda la compañía. */
export type FiltroDeCondado = { condado: Condado; tiendas?: readonly { name: string; address?: string | null }[] };

const CLAVE_DEMO = "rtg-demo-calendario-choferes";
export const TOPE_DE_FLOTA = { max_orders: 9, max_miles: 200 };

function calendarioDemo(choferes: readonly ChoferDelCalendario[]): Calendario {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CLAVE_DEMO) : null;
    if (raw) return JSON.parse(raw) as Calendario;
  } catch { /* uno nuevo */ }
  return {
    semana: choferes.flatMap((c) => [1, 2, 3, 4, 5, 6].map((dow) => ({ dow, driver_id: c.id }))),
    excepciones: [],
    cerrados: [{ day: "2026-12-02", reason: "Cerrado por el dueño" }],
    topes: choferes.map((c) => ({ driver_id: c.id, ...TOPE_DE_FLOTA })),
  };
}
function guardaDemo(c: Calendario) { try { localStorage.setItem(CLAVE_DEMO, JSON.stringify(c)); } catch { /* sin espacio */ } }

export async function leeCalendario(choferes: readonly ChoferDelCalendario[]): Promise<Calendario | null> {
  if (CUPO_LOCAL) return calendarioDemo(choferes);
  const sb = createClient();
  const [w, d, c, t] = await Promise.all([
    sb.from("delivery_driver_week").select("dow, driver_id"),
    sb.from("delivery_driver_day").select("day, driver_id, works").gte("day", masDias(new Date().toISOString().slice(0, 10), -31)),
    sb.from("delivery_closed_days").select("day, reason"),
    sb.from("driver_day_capacity").select("driver_id, max_orders, max_miles"),
  ]);
  if (w.error || d.error || c.error || t.error) return null;
  return {
    semana: w.data ?? [], excepciones: d.data ?? [], cerrados: c.data ?? [],
    topes: (t.data ?? []).map((x) => ({ ...x, max_miles: Number(x.max_miles) })),
  };
}

/** Los cambios del admin. Devuelve el error para que la pantalla lo diga. */
export type CambioDelCalendario =
  | { tipo: "dia"; day: string; driver_id: string; works: boolean | null }
  | { tipo: "semana"; dow: number; driver_id: string; trabaja: boolean }
  | { tipo: "cerrado"; day: string; cerrado: boolean; reason?: string | null }
  | { tipo: "tope"; driver_id: string; max_orders: number; max_miles: number };

export async function cambiaCalendario(cambio: CambioDelCalendario, choferes: readonly ChoferDelCalendario[]): Promise<string | null> {
  if (CUPO_LOCAL) {
    const c = calendarioDemo(choferes);
    if (cambio.tipo === "dia") {
      c.excepciones = c.excepciones.filter((e) => !(e.day === cambio.day && e.driver_id === cambio.driver_id));
      if (cambio.works !== null) c.excepciones.push({ day: cambio.day, driver_id: cambio.driver_id, works: cambio.works });
    } else if (cambio.tipo === "semana") {
      c.semana = c.semana.filter((s) => !(s.dow === cambio.dow && s.driver_id === cambio.driver_id));
      if (cambio.trabaja) c.semana.push({ dow: cambio.dow, driver_id: cambio.driver_id });
    } else if (cambio.tipo === "cerrado") {
      c.cerrados = c.cerrados.filter((x) => x.day !== cambio.day);
      if (cambio.cerrado) c.cerrados.push({ day: cambio.day, reason: cambio.reason ?? null });
    } else {
      c.topes = c.topes.filter((x) => x.driver_id !== cambio.driver_id);
      c.topes.push({ driver_id: cambio.driver_id, max_orders: cambio.max_orders, max_miles: cambio.max_miles });
    }
    guardaDemo(c);
    return null;
  }
  const sb = createClient();
  let r;
  if (cambio.tipo === "dia") {
    r = cambio.works === null
      ? await sb.from("delivery_driver_day").delete().eq("day", cambio.day).eq("driver_id", cambio.driver_id)
      : await sb.from("delivery_driver_day").upsert({ day: cambio.day, driver_id: cambio.driver_id, works: cambio.works });
  } else if (cambio.tipo === "semana") {
    r = cambio.trabaja
      ? await sb.from("delivery_driver_week").upsert({ dow: cambio.dow, driver_id: cambio.driver_id })
      : await sb.from("delivery_driver_week").delete().eq("dow", cambio.dow).eq("driver_id", cambio.driver_id);
  } else if (cambio.tipo === "cerrado") {
    r = cambio.cerrado
      ? await sb.from("delivery_closed_days").upsert({ day: cambio.day, reason: cambio.reason ?? null })
      : await sb.from("delivery_closed_days").delete().eq("day", cambio.day);
  } else {
    r = await sb.from("driver_day_capacity").upsert({ driver_id: cambio.driver_id, max_orders: cambio.max_orders, max_miles: cambio.max_miles, updated_at: new Date().toISOString() });
  }
  return r.error ? r.error.message : null;
}

/** Perfiles con su tope (o el de la flota). */
export function perfilesDe(cal: Calendario, choferes: readonly ChoferDelCalendario[], ids: readonly string[]): PerfilDeChofer[] {
  return ids.map((id) => {
    const t = cal.topes.find((x) => x.driver_id === id) ?? TOPE_DE_FLOTA;
    return { id, nombre: choferes.find((c) => c.id === id)?.nombre ?? "?", maxOrdenes: t.max_orders, maxMillas: Number(t.max_miles) };
  });
}

/** La cuenta en el navegador (demo, y la pantalla del admin en el demo). */
export function cupoLocal(cal: Calendario, choferes: readonly ChoferDelCalendario[], filas: readonly FilaParaCupo[], desde: string, n: number, excluir?: string | null, ausencias: readonly AusenciaDeChofer[] = [], filtro?: FiltroDeCondado | null): EstadoDelDia[] {
  // 375: con condado, solo cuentan sus choferes (por su tienda) y sus órdenes (por la tienda de recogida o la que vendió).
  const delCondado = filtro ? new Set(choferes.filter((c) => condadoDeTienda(c.tienda, filtro.tiendas) === filtro.condado).map((c) => c.id)) : null;
  if (filtro) filas = filas.filter((x) => condadoDeOrden(x, filtro.tiendas) === filtro.condado);
  return Array.from({ length: n }, (_, i) => {
    const fecha = masDias(desde, i);
    const ids = choferesDelDia(fecha, cal.semana, cal.excepciones, ausencias).filter((id) => !delCondado || delCondado.has(id));
    return estadoDelDia({
      fecha, cerrado: cal.cerrados.find((c) => c.day === fecha) ?? null,
      choferes: perfilesDe(cal, choferes, ids), usado: usadoDelDia(filas, fecha, excluir),
    });
  });
}

type FilaDeLaBase = {
  day: string; estado: EstadoDelDia["estado"]; motivo: EstadoDelDia["motivo"]; nota: string | null; choferes: number | null; quedan: number;
  /** Los totales solo llegan al admin (la 362 los manda en null a los demás). */
  cap_ordenes: number | null; cap_millas: number | string | null; cap_minutos: number | null;
  usado_ordenes: number | null; usado_millas: number | string | null; usado_minutos: number | null;
};

export async function cupoDeLaBase(desde: string, n: number, excluir?: string | null, condado?: Condado | null): Promise<EstadoDelDia[] | null> {
  const args = { p_desde: desde, p_hasta: masDias(desde, n - 1), p_excluir: excluir ?? null };
  let { data, error } = await createClient().rpc("cupo_de_dias", condado ? { ...args, p_condado: condado } : args);
  // Sin la 375 en la base, la firma con condado no existe: se pide el de toda la compañía, como antes.
  if (error && condado) ({ data, error } = await createClient().rpc("cupo_de_dias", args));
  if (error || !data) return null;
  return (data as FilaDeLaBase[]).map((f) => {
    const capacidad = { ordenes: f.cap_ordenes ?? 0, millas: Number(f.cap_millas ?? 0), minutos: f.cap_minutos ?? 0 };
    const usado = { ordenes: f.usado_ordenes ?? 0, millas: Number(f.usado_millas ?? 0), minutos: f.usado_minutos ?? 0 };
    const quedan = f.cap_ordenes == null ? f.quedan : Math.max(1, ordenesQueQuedan(capacidad, usado));
    return { fecha: f.day, estado: f.estado, motivo: f.motivo, nota: f.nota, choferes: f.choferes ?? 0, capacidad, usado, quedan: f.estado === "abierto" ? quedan : 0 };
  });
}

/** El cupo de `n` días desde `desde`. `filasDemo` y `choferes` solo cuentan en el demo. */
export function useCupoDeDias(desde: string | null, n: number, excluir: string | null | undefined, filasDemo: readonly FilaParaCupo[], choferes: readonly ChoferDelCalendario[], filtro?: FiltroDeCondado | null) {
  const [dias, setDias] = useState<EstadoDelDia[] | null>(null);
  const claveChoferes = choferes.map((c) => c.id).join(",");
  const cuenta = useCallback(async (): Promise<EstadoDelDia[] | null> => {
    if (!desde) return null;
    if (CUPO_LOCAL) {
      const cal = calendarioDemo(choferes);
      return cupoLocal(cal, choferes, filasDemo, desde, n, excluir, [], filtro);
    }
    return cupoDeLaBase(desde, n, excluir, filtro?.condado);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desde, n, excluir, filasDemo, claveChoferes, filtro?.condado]);
  useEffect(() => {
    let vivo = true;
    void cuenta().then((d) => { if (vivo) setDias(d); });
    return () => { vivo = false; };
  }, [cuenta]);
  return { dias, recuenta: cuenta };
}

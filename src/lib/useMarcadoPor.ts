"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useData } from "@/lib/data-provider";
import { createClient } from "@/lib/supabase/client";
import { STAGES } from "@/lib/constants";
import { todasLasFilas } from "@/lib/puntualidad";
import { shiftDateISO, todayISO } from "@/lib/utils";
import { KIND_LLEGO_A_ENTREGAR, KIND_LLEGO_A_RECOGER, KIND_DESHIZO_LLEGADA_A_ENTREGAR, KIND_DESHIZO_LLEGADA_A_RECOGER } from "@/lib/acciones-parada";
import { eventosPorOrden, marcaDeLaEtapa, type EventoDeMarca, type MarcaDeEtapa } from "@/lib/marcado-por";
import type { Delivery } from "@/lib/types";

/**
 * Los eventos que dicen QUIÉN movió cada orden de etapa (`lib/marcado-por.ts`) y, para los KPI de uso de la app, las
 * llegadas («📍 Llegué»).
 *
 * El proveedor solo tiene los últimos 1000 eventos (`EVENTS_WINDOW`), que en días de mucho trabajo no llegan ni a una
 * semana. Para no subir esa ventana a todos, aquí se hace UNA lectura ligera aparte: 5 columnas, solo los tipos de etapa
 * y de llegada (ni notas ni ediciones), desde una fecha, paginada, y guardada por sesión (una sola petición aunque la
 * pidan varias pantallas). Se junta con los del proveedor, que traen lo de este momento por tiempo real.
 *
 * Los choferes no la hacen (`extra: false`): ven sus órdenes de hoy, y la ventana del proveedor las cubre.
 * En el demo local no hay base: solo los eventos del proveedor.
 */
const SIN_BASE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/** Cuántos días hacia atrás se leen para pintar las etapas de las tablas. Más viejo: «desconocido», sin rojo. */
export const DIAS_DE_MARCAS_EN_TABLAS = 35;

export const KINDS_DE_MARCA: readonly string[] = [
  ...STAGES.map((s) => s.key), "received",
  KIND_LLEGO_A_RECOGER, KIND_LLEGO_A_ENTREGAR, KIND_DESHIZO_LLEGADA_A_RECOGER, KIND_DESHIZO_LLEGADA_A_ENTREGAR,
];

const cache = new Map<string, Promise<EventoDeMarca[]>>();

function leer(desde: string): Promise<EventoDeMarca[]> {
  const ya = cache.get(desde);
  if (ya) return ya;
  const p = (async () => {
    const sb = createClient();
    const r = await todasLasFilas<EventoDeMarca>((a, b) =>
      sb.from("order_events").select("id, delivery_id, kind, created_by, created_at")
        .in("kind", KINDS_DE_MARCA as string[]).gte("created_at", `${desde}T00:00:00Z`)
        .order("created_at", { ascending: true }).order("id", { ascending: true }).range(a, b), 40_000);
    if (r.error) throw new Error(r.error);
    return r.filas;
  })();
  cache.set(desde, p);
  p.catch(() => cache.delete(desde));
  return p;
}

export type EstadoDeEventos = "cargando" | "listo" | "error" | "solo-proveedor";

/** Los eventos de marca desde `desde` (YYYY-MM-DD), juntos con los del proveedor. */
export function useEventosDeMarca(desde: string, opciones: { extra?: boolean } = {}): { eventos: EventoDeMarca[]; estado: EstadoDeEventos } {
  const { events } = useData();
  const extra = (opciones.extra ?? true) && !SIN_BASE;
  const [leidos, setLeidos] = useState<EventoDeMarca[]>([]);
  const [estado, setEstado] = useState<EstadoDeEventos>(extra ? "cargando" : "solo-proveedor");
  useEffect(() => {
    if (!extra) { setEstado("solo-proveedor"); setLeidos([]); return; }
    let vivo = true;
    setEstado("cargando");
    leer(desde).then((f) => { if (vivo) { setLeidos(f); setEstado("listo"); } })
      .catch(() => { if (vivo) { setLeidos([]); setEstado("error"); } });
    return () => { vivo = false; };
  }, [desde, extra]);
  const eventos = useMemo(() => [...leidos, ...events], [leidos, events]);
  return { eventos, estado };
}

/** Para las tablas y la ficha: quién marcó la etapa actual de una orden. */
export function useMarcadoPor(): (d: Pick<Delivery, "id" | "stage" | "assigned_driver">) => MarcaDeEtapa | null {
  const { me, users } = useData();
  const desde = useMemo(() => shiftDateISO(todayISO(), -DIAS_DE_MARCAS_EN_TABLAS), []);
  const { eventos } = useEventosDeMarca(desde, { extra: !!me && me.role !== "driver" });
  const porOrden = useMemo(() => eventosPorOrden(eventos), [eventos]);
  return useCallback((d) => marcaDeLaEtapa(d, porOrden.get(d.id), users), [porOrden, users]);
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { guardaSalidaDelDia, leeSalidasDelDia, type ClienteDeSalidasDelDia } from "@/lib/salida-del-dia";

/**
 * La hora de salida elegida para cada chofer el día que se mira en el Gestor (360, `driver_day_start_times`; las reglas, en
 * `salida-del-dia.ts`). Como `usa-base-del-dia.ts`: «base» (la tabla está), «sin_tabla» (la 360 sin aplicar: todos a su hora
 * de siempre, el control se apaga y lo dice), «error», «demo» (sin base: vive en esta pestaña, `sessionStorage`) y «cargando».
 */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
const LLAVE_DEL_DEMO = "rtg_demo_salidas_del_dia";
const leeDelDemo = (): Record<string, Record<string, number>> => {
  try { return JSON.parse(sessionStorage.getItem(LLAVE_DEL_DEMO) ?? "{}") as Record<string, Record<string, number>>; } catch { return {}; }
};
const guardaDelDemo = (todo: Record<string, Record<string, number>>) => {
  try { sessionStorage.setItem(LLAVE_DEL_DEMO, JSON.stringify(todo)); } catch { /* sin almacén: dura lo que la pantalla */ }
};

export type FuenteDeSalidasDelDia = "base" | "sin_tabla" | "error" | "demo" | "cargando";

export interface SalidasDelDiaLeidas { salidas: Readonly<Record<string, number>>; fuente: FuenteDeSalidasDelDia; detalle?: string }

export function useSalidasDelDia(fecha: string, activo = true) {
  const [estado, setEstado] = useState<SalidasDelDiaLeidas>({ salidas: {}, fuente: "cargando" });
  const cliente = () => createClient() as unknown as ClienteDeSalidasDelDia;

  const lee = useCallback(async (): Promise<SalidasDelDiaLeidas> => {
    if (LOCAL_MODE) return { salidas: { ...(leeDelDemo()[fecha] ?? {}) }, fuente: "demo" };
    const r = await leeSalidasDelDia(cliente(), fecha);
    if (r.fuente === "base") return { salidas: r.salidas, fuente: "base" };
    return { salidas: {}, fuente: r.fuente, ...(r.fuente === "error" ? { detalle: r.detalle } : {}) };
  }, [fecha]);

  useEffect(() => {
    if (!activo || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) { setEstado({ salidas: {}, fuente: "cargando" }); return; }
    let vivo = true;
    setEstado({ salidas: {}, fuente: "cargando" });
    void lee().then((e) => { if (vivo) setEstado(e); });
    return () => { vivo = false; };
  }, [fecha, activo, lee]);

  /** Guarda la hora de un chofer ese día (`null` = vuelve a la de siempre) y vuelve a leer. Si falla, no cambia nada. */
  const guarda = async (choferId: string, min: number | null): Promise<{ ok: true } | { ok: false; detalle: string; faltaLaTabla: boolean }> => {
    if (LOCAL_MODE) {
      const todo = leeDelDemo();
      const delDia = { ...(todo[fecha] ?? {}) };
      if (min != null) delDia[choferId] = min; else delete delDia[choferId];
      guardaDelDemo({ ...todo, [fecha]: delDia });
      setEstado({ salidas: { ...delDia }, fuente: "demo" });
      return { ok: true };
    }
    const r = await guardaSalidaDelDia(cliente(), fecha, choferId, min);
    if (!r.ok) return r;
    setEstado(await lee());
    return { ok: true };
  };

  return { ...estado, guarda };
}

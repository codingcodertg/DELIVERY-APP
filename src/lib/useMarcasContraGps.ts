"use client";

import { useEffect, useState } from "react";
import type { InformeDelDia } from "@/lib/reportes-choferes/dia";
import { DIAS_MAX_DE_REPORTES } from "@/lib/reportes-choferes/permiso";
import { shiftDateISO } from "@/lib/utils";

/**
 * Los días de «Reportes de choferes» (D-907, `/api/driver-reports`) para comparar las marcas con el GPS (junta del 4 dic).
 * Es la misma lectura del Reporte: teléfono (`driver_locations`, se guarda ~30 días) y camión (TrackSolid, copia en
 * `truck_track_days`). El servidor solo da 31 días por petición: un rango mayor se recorta a sus ÚLTIMOS 31 (`recortado`).
 * En el demo local no hay servidor ni GPS: `estado: "demo"`.
 */
export type EstadoDeMarcas = "apagado" | "cargando" | "listo" | "error" | "demo";

const SIN_BASE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

export function useMarcasContraGps(desde: string | null, hasta: string | null, opciones: { choferId?: string | null; activo?: boolean } = {}) {
  const activo = opciones.activo ?? true;
  const [estado, setEstado] = useState<EstadoDeMarcas>("apagado");
  const [informes, setInformes] = useState<InformeDelDia[]>([]);
  let inicio = desde;
  let recortado = false;
  if (desde && hasta) {
    const tope = shiftDateISO(hasta, -(DIAS_MAX_DE_REPORTES - 1));
    if (desde < tope) { inicio = tope; recortado = true; }
  }
  const choferId = opciones.choferId ?? null;
  useEffect(() => {
    if (!activo || !inicio || !hasta) { setEstado("apagado"); return; }
    let vivo = true;
    setEstado("cargando");
    const q = new URLSearchParams({ from: inicio, to: hasta });
    if (choferId) q.set("driver", choferId);
    fetch(`/api/driver-reports?${q}`)
      .then(async (r) => {
        const j = await r.json().catch(() => null) as { ok?: boolean; dias?: InformeDelDia[] } | null;
        if (!vivo) return;
        // En el demo no hay servidor que conteste: «demo», no «error».
        if (!r.ok || !j?.ok) { setEstado(SIN_BASE ? "demo" : "error"); setInformes([]); return; }
        setInformes(j.dias ?? []); setEstado("listo");
      })
      .catch(() => { if (vivo) { setEstado(SIN_BASE ? "demo" : "error"); setInformes([]); } });
    return () => { vivo = false; };
  }, [activo, inicio, hasta, choferId]);
  return { estado, informes, desde: inicio, recortado };
}

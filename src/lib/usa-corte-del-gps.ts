"use client";

import { useEffect, useState } from "react";
import { diaDelPunto, esLaHoraDeLaTienda, pasoLasSiete, topeDelDia } from "@/lib/corte-del-gps";

/** Lo que el teléfono sabe del corte de hoy. `hasta`: a qué hora se apagó (ISO), para cerrar con esa hora el turno automático. */
export interface CorteDeHoy { dia: string; apagado: boolean; hasta: string | null; preguntando: boolean }

/** Cada cuánto se mira el reloj y, de 6 a 7 PM, se pregunta al servidor si ya llegó a su tienda. */
const CADA_MS = 60_000;

/**
 * El corte del GPS de hoy (`corte-del-gps.ts`) en el teléfono del chofer. El de las 7 lo da el reloj, con o sin red. El de la
 * tienda lo contesta el servidor (`/api/gps/corte`) desde los puntos guardados; por eso vale igual tras recargar o en otro
 * teléfono. Mientras llega la PRIMERA respuesta, `preguntando` evita que una carga abra un turno; sin red no se bloquea nada.
 */
export function useCorteDelGps(activo: boolean): CorteDeHoy {
  const [ahora, setAhora] = useState(() => Date.now());
  const [respuesta, setRespuesta] = useState<{ dia: string; hasta: string | null } | null>(null);

  useEffect(() => {
    if (!activo) return;
    let vivo = true;
    const mira = async () => {
      const t = Date.now();
      setAhora(t);
      if (!esLaHoraDeLaTienda(t)) return;
      const dia = diaDelPunto(t);
      let hasta: string | null = null;
      try {
        const r = await fetch("/api/gps/corte", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
        const j = r.ok ? ((await r.json()) as { dia?: string; hasta?: string | null }) : null;
        if (j?.dia === dia && typeof j.hasta === "string") hasta = j.hasta;
      } catch { /* sin red: queda el corte de las 7 */ }
      // Una vez apagado, no se enciende hasta mañana: un fallo posterior no lo borra.
      if (vivo) setRespuesta((r) => (r?.dia === dia && (r.hasta || !hasta) ? r : { dia, hasta }));
    };
    void mira();
    const id = setInterval(() => void mira(), CADA_MS);
    const alVolver = () => { if (!document.hidden) void mira(); };
    document.addEventListener("visibilitychange", alVolver);
    return () => { vivo = false; clearInterval(id); document.removeEventListener("visibilitychange", alVolver); };
  }, [activo]);

  const dia = diaDelPunto(ahora);
  const deHoy = respuesta?.dia === dia ? respuesta : null;
  if (deHoy?.hasta) return { dia, apagado: true, hasta: deHoy.hasta, preguntando: false };
  if (pasoLasSiete(ahora)) return { dia, apagado: true, hasta: new Date(topeDelDia(dia)).toISOString(), preguntando: false };
  return { dia, apagado: false, hasta: null, preguntando: activo && esLaHoraDeLaTienda(ahora) && !deHoy };
}

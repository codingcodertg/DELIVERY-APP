"use client";

import { useEffect, useRef } from "react";

/**
 * Al volver a la ventana (o a la pestaña del navegador), ponerse al día sin F5: como mucho una vez por minuto y leyendo
 * solo lo que cambió. Sin realtime y sin reloj de fondo: si nadie vuelve, no se lee nada.
 */
export const MINIMO_ENTRE_RELECTURAS_MS = 60_000;

/** La parte pura: cuándo toca leer. `pausado` = hay una ventana abierta con algo a medio escribir: se lee al cerrarla. */
export function creaAlVolver(p: { ahora: () => number; lee: () => Promise<unknown> }) {
  let ultima = p.ahora();
  let leyendo = false;
  let pendiente = false;
  const intenta = (pausado: boolean) => {
    if (pausado) { pendiente = true; return; }
    pendiente = false;
    if (leyendo || p.ahora() - ultima < MINIMO_ENTRE_RELECTURAS_MS) return;
    ultima = p.ahora();
    leyendo = true;
    void p.lee().catch(() => {}).finally(() => { leyendo = false; });
  };
  return {
    vuelve(visible: boolean, pausado: boolean) { if (visible) intenta(pausado); },
    reanuda() { if (pendiente) intenta(false); },
  };
}

/** `activo` false (el demo): no escucha nada. */
export function useAlVolver(lee: () => Promise<unknown>, { activo, pausado }: { activo: boolean; pausado: boolean }) {
  const leeAhora = useRef(lee);
  const pausadoAhora = useRef(pausado);
  const motor = useRef<ReturnType<typeof creaAlVolver> | null>(null);
  useEffect(() => { leeAhora.current = lee; });
  useEffect(() => {
    if (!activo) return;
    const m = creaAlVolver({ ahora: () => Date.now(), lee: () => leeAhora.current() });
    motor.current = m;
    const alVolver = () => m.vuelve(document.visibilityState === "visible", pausadoAhora.current);
    window.addEventListener("focus", alVolver);
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      window.removeEventListener("focus", alVolver);
      document.removeEventListener("visibilitychange", alVolver);
      motor.current = null;
    };
  }, [activo]);
  useEffect(() => {
    pausadoAhora.current = pausado;
    if (!pausado) motor.current?.reanuda();
  }, [pausado]);
}

/** Lo que cambió: las filas tocadas desde una hora, y cuántas ve AHORA quien mira. `completa` false = no cupieron todas. */
export interface Cambiadas<T> { filas: T[]; total: number; completa: boolean }

type ConFecha = { updated_at?: string | null };
/** Margen por las escrituras que aún no habían terminado cuando se leyó la lista. */
const MARGEN_MS = 2 * 60_000;

/** Desde cuándo preguntar: lo más nuevo que ya se tiene, menos el margen. Sin ninguna fecha, null: toca leer entero. */
export function desdeCuando(filas: readonly ConFecha[]): string | null {
  let max = -Infinity;
  for (const f of filas) { const t = Date.parse(f.updated_at ?? ""); if (t > max) max = t; }
  return Number.isFinite(max) ? new Date(max - MARGEN_MS).toISOString() : null;
}

/** La lista con lo que cambió, o null si no cuadra con lo que ve ahora (alguna se fue, o no cupieron): toca leer entera. */
export function conLasCambiadas<T extends ConFecha & { id: string | number }>(prev: T[], c: Cambiadas<T>): T[] | null {
  if (!c.completa) return null;
  const out = fundeCambiadas(prev, c.filas);
  return c.total >= 0 && out.length !== c.total ? null : out;
}

/** Pone las cambiadas en su sitio y añade las nuevas. Devuelve el MISMO arreglo si nada cambió; no pisa con una más vieja. */
export function fundeCambiadas<T extends ConFecha & { id: string | number }>(prev: T[], leidas: readonly T[]): T[] {
  const nuevas = new Map(leidas.map((f) => [f.id, f]));
  let cambio = false;
  const out = prev.map((a) => {
    const n = nuevas.get(a.id);
    if (!n) return a;
    nuevas.delete(a.id);
    if (Date.parse(n.updated_at ?? "") < Date.parse(a.updated_at ?? "") || JSON.stringify(n) === JSON.stringify(a)) return a;
    cambio = true;
    return n;
  });
  return cambio || nuevas.size ? [...out, ...nuevas.values()] : prev;
}

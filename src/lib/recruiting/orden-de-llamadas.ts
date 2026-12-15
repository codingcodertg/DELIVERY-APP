import type { Candidate } from "./types";

/* Orden de las listas de Llamadas (2026-12-15). El dueño quiere ver lo que agregó más reciente: por defecto fecha de
 * registro (created_at), más reciente primero. «Fecha agendada» ordena por phone_date; sin cita van al final siempre.
 * Pulsar el botón activo alterna reciente ↔ antiguo; pulsar el otro lo activa en «más reciente primero». */
export type Orden = { campo: "registro" | "agendada"; dir: "desc" | "asc" };
export const ORDEN_POR_DEFECTO: Orden = { campo: "registro", dir: "desc" };
export const CLAVE_ORDEN = "rtg_recruiting_calls_orden_v1";

export function leerOrden(guardado: string | null): Orden {
  try {
    const o = JSON.parse(guardado ?? "");
    if ((o?.campo === "registro" || o?.campo === "agendada") && (o?.dir === "asc" || o?.dir === "desc")) return { campo: o.campo, dir: o.dir };
  } catch {}
  return ORDEN_POR_DEFECTO;
}

export const siguienteOrden = (o: Orden, campo: Orden["campo"]): Orden =>
  o.campo === campo ? { campo, dir: o.dir === "desc" ? "asc" : "desc" } : { campo, dir: "desc" };

export function ordenar<T>(xs: readonly T[], cand: (x: T) => Pick<Candidate, "created_at" | "phone_date">, o: Orden): T[] {
  const f = (x: T) => {
    const c = cand(x);
    const v = o.campo === "registro" ? c.created_at : c.phone_date;
    const n = v ? Date.parse(v) : NaN;
    return Number.isNaN(n) ? null : n;
  };
  return [...xs].sort((a, b) => {
    const fa = f(a), fb = f(b);
    if (fa === null && fb === null) return 0;
    if (fa === null) return 1;
    if (fb === null) return -1;
    return o.dir === "desc" ? fb - fa : fa - fb;
  });
}

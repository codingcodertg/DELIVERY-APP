// Cambiar las horas de una sesión del cronómetro: «Editar» en Nómina y aprobar una solicitud de ajuste (revisión de nómina
// del 2026-12-22). La sesión guarda el tiempo NETO; antes estas dos vías escribían salida menos entrada y pagaban la comida,
// las pausas y el tiempo inactivo. Aquí se les resta siempre lo que la sesión ya tiene guardado, con la resta de
// `duracionNeta`, y si las horas no cambiaron no hay nada que escribir.

import { formateadorDeFecha } from "@/lib/formateador";
import { duracionNeta } from "./live-session";
import { APP_SETTINGS, addDaysISO } from "./helpers";
import type { Session, TimeRequest } from "./types";

const enMinutos = (t: string): number => { const p = String(t).split(":"); return Number(p[0]) * 60 + Number(p[1] || 0); };

/** «HH:MM» en la zona de la app; vacío sin hora. */
export function horaLocal(ms: number | null | undefined): string {
  if (!ms) return "";
  try { return formateadorDeFecha("en-US", { timeZone: APP_SETTINGS.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms)); }
  catch { return ""; }
}

/** Un día y dos horas → el rango. Una salida antes de la entrada es del día siguiente. */
export function rangoLocal(date: string, from: string, to: string): { durationSeconds: number; startMs: number; endMs: number } {
  let d = enMinutos(to) - enMinutos(from);
  if (d < 0) d += 1440;
  const startMs = new Date(`${date}T${from.length === 5 ? from : "0" + from}:00`).getTime();
  return { durationSeconds: d * 60, startMs, endMs: startMs + d * 60_000 };
}

type Descuento = Pick<Session, "lunchSeconds" | "breakSeconds" | "idleSeconds">;
/** Lo que la sesión tiene guardado y no se paga. */
export const segundosDescontados = (s: Descuento): number => (s.lunchSeconds || 0) + (s.breakSeconds || 0) + (s.idleSeconds || 0);

export type DesgloseDePago = { rango: number; almuerzo: number; pausas: number; inactivo: number; pagado: number };
export function desglose(rango: number, s: Descuento): DesgloseDePago {
  return { rango, almuerzo: s.lunchSeconds || 0, pausas: s.breakSeconds || 0, inactivo: s.idleSeconds || 0, pagado: duracionNeta(rango, s) };
}

/**
 * Lo que saldría de guardar esas horas en la sesión. Los campos van por minutos y la sesión por segundos: si dicen lo mismo
 * que ya tenía, `cambia` es false y se queda como estaba, con sus segundos.
 */
export function edicionDeSesion(s: Session, e: { date: string; from: string; to: string }): {
  cambia: boolean;
  pagadoSegundos: number;
  desglose: DesgloseDePago;
  patch: { date: string; startMs: number; endMs: number; durationSeconds: number };
} {
  const r = rangoLocal(e.date, e.from, e.to);
  // El extremo que no se movió conserva sus segundos: así el cambio en el pago es justo lo que se corrigió.
  const mismoMinuto = (nuevo: number, guardado: number | null | undefined) => (guardado && guardado >= nuevo && guardado - nuevo < 60_000 ? guardado : nuevo);
  const startMs = mismoMinuto(r.startMs, s.startMs);
  const endMs = Math.max(startMs, mismoMinuto(r.endMs, s.endMs));
  const cambia = e.date !== (s.date ?? "") || e.from !== horaLocal(s.startMs) || e.to !== horaLocal(s.endMs || s.startMs);
  const d = desglose(Math.round((endMs - startMs) / 1000), s);
  const pagadoSegundos = cambia ? d.pagado : s.durationSeconds || 0;
  return { cambia, pagadoSegundos, desglose: { ...d, pagado: pagadoSegundos }, patch: { date: e.date, startMs, endMs, durationSeconds: d.pagado } };
}

/** Lo que se pagaría de la sesión si se aprueba el ajuste (antes de recortar lo que pise otra sesión). */
export function pagadoDelAjuste(s: Session, p: { date: string; fromTime: string; toTime: string }): DesgloseDePago {
  return edicionDeSesion(s, { date: p.date, from: p.fromTime, to: p.toTime }).desglose;
}

/**
 * Un rango que otra sesión parte en varias piezas: lo no pagado se resta UNA vez, de la primera pieza, y solo lo que no
 * quepa en ella pasa a la siguiente.
 */
export function reparteDescuento(piezas: number[], descuento: number): { pagado: number; descontado: number }[] {
  let queda = descuento;
  return piezas.map((seg) => {
    const descontado = Math.min(seg, queda);
    queda -= descontado;
    return { pagado: seg - descontado, descontado };
  });
}

/** Dónde buscar la sesión de una solicitud: su día y una semana a cada lado, porque el ajuste puede moverla de día. */
export const ventanaDeSesion = (date: string): [string, string] => [addDaysISO(date, -8), addDaysISO(date, 8)];

/**
 * La sesión de una solicitud: libre, ya dentro de un pago, o no está. La solicitud tiene que ser del dueño de la sesión:
 * la de otra persona (o una solicitud sin dueño) cuenta como que no está.
 */
export function sesionDeLaSolicitud(sesiones: Session[], id: string, uid: string): { estado: "libre" | "pagada"; sesion: Session } | { estado: "no-esta" } {
  const sesion = id && uid ? sesiones.find((s) => s.id === id && s.employeeUid === uid) : undefined;
  if (!sesion) return { estado: "no-esta" };
  return { estado: sesion.payrollId ? "pagada" : "libre", sesion };
}

/** Las solicitudes sin resolver de una persona en un periodo: pagarlo ahora lo dejaría cerrado sin ellas. */
export function solicitudesPendientes(solicitudes: TimeRequest[], uid: string, desde: string, hasta: string): TimeRequest[] {
  return solicitudes.filter((r) => {
    const dia = String((r.payload as Record<string, unknown> | null)?.date ?? "");
    return r.status === "pending" && r.employeeUid === uid && dia >= desde && dia <= hasta;
  });
}

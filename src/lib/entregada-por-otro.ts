/**
 * Cambiar la entrega (solo admin), en una orden YA entregada del Gestor: quién la entregó, qué día, o las dos cosas.
 *
 * Nació como «No fue este chofer»: pedía siempre a otra persona y, con hora de entrega registrada, dejaba el día fijo. El dueño
 * (2026-12-31): «que se cambie a Change Delivery para que ahí se elija si fue el día anterior poder elegir fechas o si se
 * entregó por alguien más». La etapa no se toca: sigue entregada.
 *
 * La hora registrada es la del toque. Si el admin dice que fue otro día, esa hora no es la de la entrega: se quita (como cuando
 * la marca la oficina, 473) y queda escrita en la nota. Además, con hora de otro día la base no deja mover la fecha (222).
 *
 * Reglas puras (sin base ni pantalla): el Gestor las usa en el diálogo y los tests las fijan.
 */

import { formateadorDeFecha } from "@/lib/formateador";
import { ahoraDelNegocio } from "@/lib/salida-de-la-medida";

/** Largo máximo de «Quién la entregó». */
export const LARGO_MAX_QUIEN = 80;

/** Lo que se lee de la orden. */
export interface OrdenEntregada { assigned_driver?: string | null; delivery_date?: string | null; pod_delivered_at?: string | null }

/** Lo que el diálogo escribe: solo lo que cambia, y los puestos a null (eran de la ruta o del día de antes). */
export interface ParcheDeLaEntrega {
  assigned_driver?: string;
  delivery_date?: string;
  pod_delivered_at?: null;
  route_seq: null;
  load_no: null;
  pickup_seq?: null;
}

export type MotivoDeCambioDeEntrega = "sin-cambios" | "quien-largo" | "dia-no-valido" | "dia-futuro";

const TIENDA_CON_PREFIJO = /^warehouse\s/i;
const FECHA_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `yyyy-mm-dd` que existe de verdad (no 2026-02-31). */
export function esFechaISO(valor: string): boolean {
  const m = FECHA_ISO.exec(valor);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === valor;
}

/**
 * Sugerencias para «Quién la entregó»: «Warehouse <tienda>» (la tienda de la orden, sin repetir el prefijo si ya lo trae)
 * y los nombres de las demás rutas del día. Sin duplicados (sin mayúsculas) y sin el chofer actual.
 */
export function sugerenciasDeQuien(tienda: string | null | undefined, lanes: readonly string[], choferActual: string | null | undefined): string[] {
  const actual = (choferActual ?? "").trim().toLowerCase();
  const t = (tienda ?? "").trim();
  const candidatos = [t ? (TIENDA_CON_PREFIJO.test(t) ? t : `Warehouse ${t}`) : "", ...lanes.map((l) => (l ?? "").trim())];
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const c of candidatos) {
    const clave = c.toLowerCase();
    if (!c || clave === actual || vistos.has(clave)) continue;
    vistos.add(clave);
    out.push(c);
  }
  return out;
}

/** El día y la hora de Texas de la hora de entrega registrada; null si la orden no la tiene. */
export function horaRegistrada(pod: string | null | undefined): { dia: string; hora: string } | null {
  if (!pod) return null;
  const instante = new Date(pod);
  if (Number.isNaN(instante.getTime())) return null;
  const hora = formateadorDeFecha("en-GB", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit" }).format(instante);
  return { dia: ahoraDelNegocio(instante).fecha, hora };
}

/** El día en que está la orden ahora: el que decide en qué ruta sale. */
export function diaDeLaOrden(o: OrdenEntregada): string {
  return (o.delivery_date ?? "").slice(0, 10) || (horaRegistrada(o.pod_delivered_at)?.dia ?? "");
}

/** Qué cambia. «Quién» vacío, o el mismo chofer, es dejarlo como está. `quitaHora`: la registrada es de otro día. */
export function queCambia(o: OrdenEntregada, { quien, dia }: { quien: string; dia: string }) {
  const q = quien.trim();
  const cambiaQuien = q !== "" && q.toLowerCase() !== (o.assigned_driver ?? "").trim().toLowerCase();
  const cambiaDia = dia !== (o.delivery_date ?? "").slice(0, 10);
  const registrada = horaRegistrada(o.pod_delivered_at);
  return { cambiaQuien, cambiaDia, quitaHora: cambiaDia && !!registrada && registrada.dia !== dia };
}

/** El motivo por el que no se puede guardar, o null si está bien. `hoy` es el día de Texas (yyyy-mm-dd). */
export function validaCambioDeEntrega(o: OrdenEntregada, { quien, dia, hoy }: { quien: string; dia: string; hoy: string }): MotivoDeCambioDeEntrega | null {
  if (quien.trim().length > LARGO_MAX_QUIEN) return "quien-largo";
  if (!esFechaISO(dia)) return "dia-no-valido";
  if (dia > hoy) return "dia-futuro";
  const c = queCambia(o, { quien, dia });
  return c.cambiaQuien || c.cambiaDia ? null : "sin-cambios";
}

/** El parche de la orden. La recogida (`pickup_seq`) solo va si la base tiene esa columna (154). */
export function parcheDeCambioDeEntrega(o: OrdenEntregada, { quien, dia, conRecogida }: { quien: string; dia: string; conRecogida: boolean }): ParcheDeLaEntrega {
  const c = queCambia(o, { quien, dia });
  return {
    ...(c.cambiaQuien ? { assigned_driver: quien.trim() } : {}),
    ...(c.cambiaDia ? { delivery_date: dia } : {}),
    ...(c.quitaHora ? { pod_delivered_at: null } : {}),
    route_seq: null,
    load_no: null,
    ...(conRecogida ? { pickup_seq: null } : {}),
  };
}

/** La nota del historial, en las dos lenguas (una línea, como las demás notas bilingües), con lo que había antes. */
export function notaDeCambioDeEntrega(o: OrdenEntregada, { quien, dia }: { quien: string; dia: string }): string {
  const c = queCambia(o, { quien, dia });
  const antes = (o.assigned_driver ?? "").trim();
  const q = c.cambiaQuien ? quien.trim() : antes;
  const diaAntes = diaDeLaOrden(o);
  const reg = c.quitaHora ? horaRegistrada(o.pod_delivered_at) : null;
  const en = `Delivered on ${dia}${q ? ` by ${q}` : ""}${c.cambiaQuien && antes ? `, not by ${antes}` : ""}`
    + (c.cambiaDia && diaAntes ? `; it was on ${diaAntes}` : "") + (reg ? ` (recorded time ${reg.dia} ${reg.hora} removed)` : "") + ".";
  const es = `Entregada el ${dia}${q ? ` por ${q}` : ""}${c.cambiaQuien && antes ? `, no por ${antes}` : ""}`
    + (c.cambiaDia && diaAntes ? `; estaba en el ${diaAntes}` : "") + (reg ? ` (se quitó la hora registrada, ${reg.dia} ${reg.hora})` : "") + ".";
  return `${en} / ${es}`;
}

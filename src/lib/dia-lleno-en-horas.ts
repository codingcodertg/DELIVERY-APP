/**
 * Aviso de «día lleno» en HORAS de ruta (reemplaza el bloqueo por cupo de D-1235, que se apagó en D-1266/#1069).
 *
 * Antes (D-1235): un día se llenaba con el primero de tres topes —órdenes, millas ida y vuelta o minutos de turno con
 * 45 mph y 20 min por parada— y ventas quedaba BLOQUEADO. Falló porque millas y órdenes no dicen cuánto trabaja un
 * chofer (diez entregas cortas no son diez largas) y porque bloquear dejaba a ventas sin poder vender: el dueño lo quitó
 * («ya quita los bloqueos de los días»). Ahora: se calcula la carga del día en HORAS con el modelo de tiempos medido por
 * GPS (`tiempos-de-servicio.ts`) y el manejo planeado de cada orden, y si el día ya pasa el turno se AVISA con una
 * sugerencia. Si el vendedor sigue, la orden se guarda y queda una nota estándar para que logística la revise.
 *
 * Modelo (todo puro, sin llamar a Google: solo columnas ya guardadas):
 *  - Manejo de una orden = su manejo planeado (`route_duration`, el mismo que usa el motor y los KPI), ida y vuelta (×2).
 *    Sin `route_duration`: `route_miles` ÷ VELOCIDAD_MEDIA_MPH; sin millas, MILLAS_IDA_POR_DEFECTO.
 *  - Servicio = carga por pallets (`cargaPorPalletsMin`) + descarga (`minutosDeDescarga`).
 *  - Cada camión (chofer asignado, o el grupo «sin chofer» de esa tienda) paga UNA visita fija de carga por día
 *    (`cargaFijaDeTienda`), no una por orden.
 *  - Se agrupa por la tienda de recogida (si no, la que vende). Capacidad del día en esa tienda =
 *    TURNO_HORAS × camiones (los choferes distintos ya asignados ese día, mínimo 1). Sábado: TURNO_HORAS_SABADO.
 * Es una aproximación a propósito barata: no ordena paradas ni encadena tramos como el optimizador.
 */
import { minutosDeManejo, VELOCIDAD_MEDIA_MPH } from "@/lib/metas-de-choferes";
import { cargaFijaDeTienda, cargaPorPalletsMin, minutosDeDescarga } from "@/lib/tiempos-de-servicio";
import { diaDeLaSemana, ETAPAS_SIN_CUPO, masDias, MILLAS_IDA_POR_DEFECTO } from "@/lib/cupo-del-dia";

/** Horas de un turno de chofer entre semana: pasar de aquí es «día lleno». 9 h ≈ 8:30 → 17:30 con margen. */
export const TURNO_HORAS = 9;
/** El sábado cierra antes (8:30 → 16:00). */
export const TURNO_HORAS_SABADO = 7.5;
/** Texto estándar del evento 'note' que marca la orden para que logística la revise. Empieza igual siempre: se busca por él. */
export const PREFIJO_NOTA_DIA_LLENO = "⚠ Día lleno:";

export type FilaParaHoras = {
  id?: string; delivery_date?: string | null; stage?: string | null; is_training?: boolean | null; customer_pickup?: boolean | null;
  pickup_name?: string | null; store?: string | null; assigned_driver?: string | null;
  route_duration?: string | null; route_miles?: number | string | null;
  est_pallets?: number | null; actual_pallets?: number | null;
};
export type HorasDelDia = { fecha: string; horas: number; capacidad: number; camiones: number; ordenes: number };

const clave = (s: string | null | undefined) => String(s ?? "").trim().toLowerCase();
export const tiendaDeLaFila = (f: Pick<FilaParaHoras, "pickup_name" | "store">): string => (f.pickup_name || f.store || "").trim();

export function turnoHoras(fecha: string): number {
  const dow = diaDeLaSemana(fecha);
  return dow === 0 ? 0 : dow === 6 ? TURNO_HORAS_SABADO : TURNO_HORAS;
}

/** Minutos que una orden suma a su camión (sin la visita fija de carga). */
export function minutosDeLaOrden(f: Pick<FilaParaHoras, "route_duration" | "route_miles" | "est_pallets" | "actual_pallets">): number {
  let ida = minutosDeManejo(f.route_duration);
  if (ida == null || ida <= 0) {
    const mi = Number(f.route_miles);
    ida = ((Number.isFinite(mi) && mi > 0 ? mi : MILLAS_IDA_POR_DEFECTO) / VELOCIDAD_MEDIA_MPH) * 60;
  }
  const p = f.actual_pallets ?? f.est_pallets;
  const minutos = 2 * ida + cargaPorPalletsMin(p) + minutosDeDescarga(p);
  return Math.round(minutos); // minutos de tiempo
}

const viva = (f: FilaParaHoras) => !f.is_training && !f.customer_pickup && !(ETAPAS_SIN_CUPO as readonly string[]).includes(f.stage ?? "");

/** La carga de una fecha en una tienda: horas usadas, capacidad y camiones. `excluir` = la propia orden. */
export function horasDelDia(filas: readonly FilaParaHoras[], fecha: string, tienda: string, excluir?: string | null): HorasDelDia {
  const t = clave(tienda);
  const porCamion = new Map<string, number>();
  let ordenes = 0;
  for (const f of filas) {
    if ((f.delivery_date ?? "").slice(0, 10) !== fecha || !viva(f) || (excluir && f.id === excluir)) continue;
    if (t && clave(tiendaDeLaFila(f)) !== t) continue;
    const camion = f.assigned_driver || "__sin_chofer__";
    porCamion.set(camion, (porCamion.get(camion) ?? 0) + minutosDeLaOrden(f));
    ordenes++;
  }
  let min = 0;
  for (const m of porCamion.values()) min += m + cargaFijaDeTienda(tienda);
  const choferes = [...porCamion.keys()].filter((k) => k !== "__sin_chofer__").length;
  const camiones = Math.max(1, choferes);
  return { fecha, horas: Math.round((min / 60) * 10) / 10, capacidad: turnoHoras(fecha) * camiones, camiones, ordenes };
}

/** ¿Con la orden nueva (`extraMin`) el día pasa del turno? Domingo siempre (capacidad 0). */
export function vaLleno(d: HorasDelDia, extraMin = 0): boolean {
  return d.horas + extraMin / 60 > d.capacidad + 1e-9;
}

/** El primer día después de `fecha` (sin domingos) con espacio para `extraMin`. */
export function proximoDiaConEspacio(dias: readonly HorasDelDia[], fecha: string, extraMin = 0): string | null {
  return [...dias].sort((a, b) => a.fecha.localeCompare(b.fecha))
    .find((d) => d.fecha > fecha && turnoHoras(d.fecha) > 0 && !vaLleno(d, extraMin))?.fecha ?? null;
}

/** Las horas de `n` días desde `desde` en una tienda. */
export function horasDeVariosDias(filas: readonly FilaParaHoras[], desde: string, n: number, tienda: string, excluir?: string | null): HorasDelDia[] {
  return Array.from({ length: n }, (_, i) => horasDelDia(filas, masDias(desde, i), tienda, excluir));
}

const h1 = (h: number) => (Math.round(h * 10) / 10).toString();

export function textoDiaLleno(d: HorasDelDia, sugerencia: string | null, es: boolean): string {
  const s = sugerencia ?? (es ? "ninguno en las próximas dos semanas" : "none in the next two weeks");
  return es ? `Ese día ya va lleno (${h1(d.horas)} h de ruta). Sugerencia: ${s}`
    : `That day is already full (${h1(d.horas)} h of route). Suggestion: ${s}`;
}

/** La nota estándar que deja la orden marcada para logística. */
export function notaDiaLleno(d: HorasDelDia, tienda: string): string {
  return `${PREFIJO_NOTA_DIA_LLENO} se agendó el ${d.fecha} con ${h1(d.horas)} h de ruta en ${tienda || "la tienda"} (turno ${h1(d.capacidad)} h). Logística: revisar.`;
}

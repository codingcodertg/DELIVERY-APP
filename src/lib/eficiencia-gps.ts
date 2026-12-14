import type { InformeDelDia } from "./reportes-choferes/dia";
import type { FuenteDeRastro } from "./reportes-choferes/rastro";

/**
 * Los minutos REALES de un día de chofer para la Efficiency, sacados del GPS (el dueño, 2026-12-14: las marcas no son
 * confiables). Sale del mismo informe de «Reportes de choferes» (`/api/driver-reports`), que ya junta el rastro del
 * camión del día (TrackSolid, la copia guardada en `truck_track_days`, con el camión que llevó ese día según
 * `camionesDelDia`) o, si no hubo camión, el del teléfono (`driver_locations`).
 *
 *  - **Inicio**: cuando el vehículo SALE del sitio de la primera recogida del día (la salida más temprana de una recogida
 *    vista por el GPS). Si ninguna recogida se vio, la salida del sitio donde empezó el día (una tienda).
 *  - **Fin**: cuando termina la última entrega (la salida más tardía de una entrega vista por el GPS; si no se le vio
 *    irse, su llegada). Si ninguna entrega se vio, el fin del turno fichado (lo pone `kpi-de-choferes.ts`).
 *  - Un rastro ESCASO (huecos grandes) no da horas de salida: sin dato.
 *
 * Puro: sin base, sin red, sin React.
 */
export interface TiempoGpsDelDia { inicio: number; fin: number | null; fuente: FuenteDeRastro }

const delGps = (f: string | null) => f === "camion" || f === "telefono";

export function tiempoGpsDelInforme(inf: InformeDelDia): TiempoGpsDelDia | null {
  const fuente = inf.rastro.fuente;
  if (!fuente || inf.rastro.escaso) return null;
  const salidasP = inf.paradas.filter((p) => p.tipo === "P" && delGps(p.fuente) && p.salida != null).map((p) => p.salida!);
  const inicio = salidasP.length ? Math.min(...salidasP) : inf.real.primeraSalida;
  if (inicio == null) return null;
  const finesD = inf.paradas.filter((p) => p.tipo === "D" && delGps(p.fuente) && (p.salida ?? p.llegada) != null).map((p) => (p.salida ?? p.llegada)!);
  const fin = finesD.length ? Math.max(...finesD) : null;
  return { inicio, fin: fin != null && fin > inicio ? fin : null, fuente };
}

/** Clave `chofer|fecha` → tiempo GPS, de los informes que ya tiene la pantalla. */
export function tiemposGpsPorDia(informes: readonly InformeDelDia[]): Map<string, TiempoGpsDelDia> {
  const m = new Map<string, TiempoGpsDelDia>();
  for (const inf of informes) {
    const t = tiempoGpsDelInforme(inf);
    if (t) m.set(`${inf.chofer}|${inf.fecha}`, t);
  }
  return m;
}

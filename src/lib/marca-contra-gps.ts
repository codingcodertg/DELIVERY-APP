import type { InformeDelDia, ParadaDelInforme } from "@/lib/reportes-choferes/dia";
import type { FuenteDeRastro, PuntoDeRastro } from "@/lib/reportes-choferes/rastro";
import { PERMANENCIA_MIN_S, permanenciaS, visitasA, type Visita } from "@/lib/reportes-choferes/visitas";

/**
 * La marca del chofer contra lo que dice el GPS (junta del 4 dic). Andrés, viendo la ruta de Ernesto: «those marks are not
 * okay, not accurate. He was doing it like way after because I was monitoring him». La hora que se guarda al tocar
 * «Entregado» / «Recogido» es la del TOQUE; el camión (TrackSolid) o el teléfono del chofer (`driver_locations`) dicen cuándo
 * estuvo de verdad en la parada.
 *
 * No hay cálculo nuevo de visitas: es el de «Reportes de choferes» (D-907, `informeDelDia`), que ya ancla cada parada a la
 * ÚLTIMA visita que empezó antes del toque (no al orden del plan: Ernesto hizo sus paradas en otro orden) y prefiere el rastro
 * del camión al del teléfono. Aquí solo se compara:
 *   · retraso = toque − salida detectada (minutos). Tocar DURANTE la visita es 0.
 *   · «marca tardía» si el retraso pasa de 15 minutos (`MINUTOS_DE_MARCA_TARDIA`).
 *   · Solo con el toque del PROPIO chofer (`la_marco_otra_persona` no cuenta: es cuando alguien la cerró desde un escritorio)
 *     y solo con hora de rastro. Si no se vio irse (el rastro acaba dentro de la parada), no se acusa.
 *
 * Puro: sin base, sin red, sin reloj.
 */
export const MINUTOS_DE_MARCA_TARDIA = 15;

export interface MarcaContraGps {
  clave: string; ordenId: string; tipo: "P" | "D"; lugar: string;
  /** Milisegundos (época). */
  llegada: number; salida: number; toque: number;
  fuente: FuenteDeRastro;
  /** Minutos entre la salida detectada y el toque (0 si tocó estando ahí). */
  retrasoMin: number;
  tardia: boolean;
  /** El rastro acaba dentro de la parada: no se vio irse, la salida es «al menos». */
  salidaSinVer: boolean;
}

export function marcaContraGps(p: ParadaDelInforme, informe?: Pick<InformeDelDia, "visitas" | "rastro">): MarcaContraGps | null {
  if (!p.toque || p.toqueDeOtraPersona) return null;
  if ((p.fuente !== "camion" && p.fuente !== "telefono") || p.llegada == null || p.salida == null) return null;
  // «Truncada» es no ver llegar O no ver irse; solo lo segundo (el rastro acaba en la visita) deja la salida en duda.
  const salidaSinVer = !!(informe && p.visita != null && informe.visitas[p.visita]?.truncada && informe.rastro.hasta != null && p.salida >= informe.rastro.hasta);
  const retrasoMin = Math.max(0, Math.round((p.toque.t - p.salida) / 60_000));
  return {
    clave: p.clave, ordenId: p.ordenId, tipo: p.tipo, lugar: p.lugar, llegada: p.llegada, salida: p.salida, toque: p.toque.t, fuente: p.fuente,
    retrasoMin, tardia: !salidaSinVer && retrasoMin > MINUTOS_DE_MARCA_TARDIA, salidaSinVer,
  };
}

export function marcasDelDia(informe: InformeDelDia): MarcaContraGps[] {
  return informe.paradas.flatMap((p) => { const m = marcaContraGps(p, informe); return m ? [m] : []; });
}

export interface ResumenDeMarcas {
  /** Paradas con toque del chofer Y hora del GPS: las que se pueden comparar. */
  comparadas: number;
  tardias: number;
  /** El mayor retraso de una marca tardía, en minutos. */
  peorMin: number | null;
}

/** Por chofer (nombre, como `assigned_driver` y los KPIs): cuántas marcas se compararon y cuántas fueron tardías. */
export function resumenPorChofer(informes: readonly InformeDelDia[]): Map<string, ResumenDeMarcas> {
  const out = new Map<string, ResumenDeMarcas>();
  for (const inf of informes) {
    const r = out.get(inf.chofer) ?? { comparadas: 0, tardias: 0, peorMin: null };
    for (const m of marcasDelDia(inf)) {
      r.comparadas++;
      if (m.tardia) { r.tardias++; r.peorMin = Math.max(r.peorMin ?? 0, m.retrasoMin); }
    }
    out.set(inf.chofer, r);
  }
  return out;
}

/** Por orden: sus marcas (recogida y entrega) en esos informes. Para la ficha de la orden y la tarjeta del chofer. */
export function marcasPorOrden(informes: readonly InformeDelDia[]): Map<string, MarcaContraGps[]> {
  const out = new Map<string, MarcaContraGps[]>();
  for (const inf of informes) for (const m of marcasDelDia(inf)) out.set(m.ordenId, [...(out.get(m.ordenId) ?? []), m]);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// «Mi ruta»: el recordatorio al chofer
// ---------------------------------------------------------------------------------------------------------------

export interface ParadaPorMarcar { clave: string; ordenId: string; tipo: "P" | "D"; nombre: string; lat: number; lng: number }

export type Recordatorio =
  | { tipo: "en_la_parada"; parada: ParadaPorMarcar; desde: number }
  | { tipo: "se_fue_sin_marcar"; parada: ParadaPorMarcar; salida: number };

/** Lo que se mira hacia atrás: una visita que acabó hace más de esto ya no se recuerda (otro aviso lo cubrirá). */
export const HORAS_DEL_RECORDATORIO = 3;
/** Sin una posición en estos minutos, «sigue en la parada» ya no se puede afirmar. */
export const MINUTOS_POSICION_FRESCA = 10;

/**
 * Qué decirle al chofer AHORA, con su propio rastro del teléfono (lo que `driver_locations` guardó y lo que la página
 * tomó) y sus paradas aún sin marcar. Las mismas reglas de visita del Reporte (150 m, 2 min, un hueco de más de 20 min
 * corta la visita):
 *   · Está dentro de una parada sin marcar desde hace 2 min o más, con posición fresca → «estás en X: márcala al terminar».
 *   · Estuvo (2 min o más) en una parada que sigue sin marcar y ya se fue → «saliste de X sin marcarla».
 * Si hay las dos, manda la de ahora. Si se fue de varias, la más reciente.
 */
export function recordatorioDeMarca(paradas: readonly ParadaPorMarcar[], puntos: readonly PuntoDeRastro[], ahora: number): Recordatorio | null {
  const desde = ahora - HORAS_DEL_RECORDATORIO * 3_600_000;
  const ps = puntos.filter((p) => p.t >= desde && p.t <= ahora && Number.isFinite(p.lat) && Number.isFinite(p.lng)).sort((a, b) => a.t - b.t);
  if (!ps.length) return null;
  const rastro = { fuente: "telefono" as const, puntos: ps };
  const fresca = ahora - ps[ps.length - 1].t <= MINUTOS_POSICION_FRESCA * 60_000;
  let ahi: Recordatorio | null = null, fuera: Recordatorio | null = null;
  for (const parada of paradas) {
    const vs: Visita[] = visitasA(rastro, parada);
    const ultima = vs[vs.length - 1];
    if (!ultima) continue;
    if (ultima.seQuedo) {
      if (fresca && permanenciaS(ultima) >= PERMANENCIA_MIN_S && (!ahi || ultima.llegada > (ahi as { desde: number }).desde)) ahi = { tipo: "en_la_parada", parada, desde: ultima.llegada };
      continue;
    }
    const valida = [...vs].reverse().find((v) => !v.seQuedo && permanenciaS(v) >= PERMANENCIA_MIN_S);
    if (valida && (!fuera || valida.salida > (fuera as { salida: number }).salida)) fuera = { tipo: "se_fue_sin_marcar", parada, salida: valida.salida };
  }
  return ahi ?? fuera;
}

/**
 * «Metas personales» (rama kpi-metas, 2026-12-05). El dueño: KPIs para que cada quien compita contra sí mismo («them
 * against them»), no para perseguirlos; «los KPI se hacen measuring todo y también se ponen en reportes; warehouse ya usa
 * el app al igual que los drivers».
 *
 * Aquí lo que no toca la base ni React: la lista de métricas (con su fuente), la semana (domingo a sábado, como el KPI de
 * entregas del almacén), y la regla de la meta, la mejor semana y la racha. Las cifras de cada semana NO se recalculan aquí:
 *  - choferes → `kpisDeChoferes` (D-1248) corrido una vez por semana;
 *  - almacén → `order_events` (`ready`, `fulfilling`, `picked_up`) y `deliveries.approved_at`, con la misma regla de
 *    «lista a tiempo» de `kpi-entregas.ts` (último `ready` estrictamente antes del primer `picked_up`).
 *
 * La regla de la meta (la pidió el dueño así):
 *  - meta = promedio de las últimas 4 semanas CERRADAS con dato (dentro de las 8 anteriores a la semana que se juzga),
 *    mejorado un 10 %: ×1.1 si más es mejor, ×0.9 si menos es mejor. Los % no pasan de 100.
 *  - con menos de 4 semanas con dato no hay meta: «armando tu base», nunca un número inventado.
 *  - si el promedio de una métrica «menos es mejor» es 0, la meta es 0: «sigue así».
 *  - el admin puede poner la meta a mano por persona y métrica (`kpi_goal_overrides`, migración 378); manda sobre la calculada.
 *  - racha = semanas cerradas seguidas cumplidas, de la última hacia atrás. Una semana sin dato se salta (no rompe);
 *    una sin meta o no cumplida la corta.
 *  - una semana en curso de una métrica de VOLUMEN se enseña como avance («12 de 20 hasta hoy»), no como falla.
 */
import type { KpiDeChofer } from "./kpi-de-choferes";

export type Area = "driver" | "warehouse";
export type IdMetrica =
  | "ch_paradas" | "ch_paradas_dia" | "ch_a_tiempo" | "ch_pod" | "ch_min_parada" | "ch_muerto_dia" | "ch_fallidas" | "ch_millas" | "ch_marcas_tarde"
  | "al_listas" | "al_pallets" | "al_a_tiempo" | "al_prep_horas" | "al_respuesta_min" | "al_tarde";

export interface Metrica {
  id: IdMetrica;
  area: Area;
  en: string; es: string;
  /** Unidad corta para pintar: "%", "h", "min" o "". */
  unidad: "%" | "h" | "min" | "";
  mejorSiSube: boolean;
  /** Volumen (se acumula en la semana): la semana en curso se enseña como avance. */
  volumen?: true;
  /** Solo dato, sin meta (más millas no es mejor ni peor). */
  sinMeta?: true;
  /** Solo la ve gerencia (el dato sale de una pantalla que el chofer no puede abrir). */
  soloEquipo?: true;
  /** De dónde sale, en una línea (se enseña en la ayuda de la pantalla). */
  fuenteEn: string; fuenteEs: string;
}

export const METRICAS: readonly Metrica[] = [
  { id: "ch_paradas", area: "driver", en: "Stops", es: "Paradas", unidad: "", mejorSiSube: true, volumen: true,
    fuenteEn: "Delivered orders (customers + transfers) by delivery date", fuenteEs: "Órdenes entregadas (clientes + traslados) por fecha de entrega" },
  { id: "ch_paradas_dia", area: "driver", en: "Stops / day", es: "Paradas / día", unidad: "", mejorSiSube: true,
    fuenteEn: "Stops ÷ days with stops", fuenteEs: "Paradas ÷ días con paradas" },
  { id: "ch_a_tiempo", area: "driver", en: "On-time", es: "A tiempo", unidad: "%", mejorSiSube: true,
    fuenteEn: "Customer deliveries with POD time inside the window", fuenteEs: "Entregas a cliente con hora de POD dentro de la ventana" },
  { id: "ch_pod", area: "driver", en: "Photo / signature", es: "Foto / firma", unidad: "%", mejorSiSube: true,
    fuenteEn: "Stops with a POD photo or signature", fuenteEs: "Paradas con foto o firma de entrega" },
  { id: "ch_min_parada", area: "driver", en: "Min / stop", es: "Min / parada", unidad: "min", mejorSiSube: false,
    fuenteEn: "First pickup/POD mark to last POD ÷ stops (estimate)", fuenteEs: "De la primera marca a la última POD ÷ paradas (estimado)" },
  { id: "ch_muerto_dia", area: "driver", en: "Idle / day", es: "Muerto / día", unidad: "min", mejorSiSube: false,
    fuenteEn: "Gaps over 45 min between marks, per day (estimate)", fuenteEs: "Huecos de más de 45 min entre marcas, por día (estimado)" },
  { id: "ch_fallidas", area: "driver", en: "Failed / redelivered", es: "Fallidas / reentregas", unidad: "", mejorSiSube: false,
    fuenteEn: "Rejected orders + orders that had to be delivered again", fuenteEs: "Órdenes rechazadas + las que se volvieron a entregar" },
  { id: "ch_millas", area: "driver", en: "Miles", es: "Millas", unidad: "", mejorSiSube: true, volumen: true, sinMeta: true,
    fuenteEn: "Route miles × 2 (info only)", fuenteEs: "Millas de ruta × 2 (solo dato)" },
  { id: "ch_marcas_tarde", area: "driver", en: "Late marks vs GPS", es: "Marcas tardías vs GPS", unidad: "%", mejorSiSube: false, soloEquipo: true,
    fuenteEn: "Own tap more than 15 min after GPS shows leaving (Driver reports, last 31 days)", fuenteEs: "Toque propio más de 15 min después de que el GPS lo ve salir (Reportes de choferes, últimos 31 días)" },
  { id: "al_listas", area: "warehouse", en: "Orders marked ready", es: "Órdenes listas", unidad: "", mejorSiSube: true, volumen: true,
    fuenteEn: "Orders whose last «Ready» was marked by the person", fuenteEs: "Órdenes cuyo último «Lista» marcó la persona" },
  { id: "al_pallets", area: "warehouse", en: "Pallets prepared", es: "Pallets preparados", unidad: "", mejorSiSube: true, volumen: true,
    fuenteEn: "Pallets of those orders", fuenteEs: "Pallets de esas órdenes" },
  { id: "al_a_tiempo", area: "warehouse", en: "Ready before driver", es: "Lista antes del chofer", unidad: "%", mejorSiSube: true,
    fuenteEn: "Of the person's orders picked up: «Ready» strictly before pickup", fuenteEs: "De sus órdenes recogidas: «Lista» antes de la recogida" },
  { id: "al_prep_horas", area: "warehouse", en: "Approval → ready", es: "Aprobada → lista", unidad: "h", mejorSiSube: false,
    fuenteEn: "Median hours from approval to the person's «Ready»", fuenteEs: "Mediana de horas de la aprobación a su «Lista»" },
  { id: "al_respuesta_min", area: "warehouse", en: "Time to start", es: "Tiempo en empezar", unidad: "min", mejorSiSube: false,
    fuenteEn: "Median minutes from approval to the person's «Preparing»", fuenteEs: "Mediana de minutos de la aprobación a su «Preparando»" },
  { id: "al_tarde", area: "warehouse", en: "Marked after pickup", es: "Marcadas tras la recogida", unidad: "", mejorSiSube: false,
    fuenteEn: "The person's «Ready» came at or after the driver's pickup", fuenteEs: "Su «Lista» llegó con o después de la recogida" },
];

export const metrica = (id: IdMetrica) => METRICAS.find((m) => m.id === id)!;

/** Quién ve la tabla del EQUIPO y el informe semanal (y pone metas a mano: solo admin). El resto ve solo su tarjeta. */
export const ROLES_DEL_EQUIPO = ["admin", "logistics", "manager"] as const;
export const veElEquipo = (role: string | null | undefined) => (ROLES_DEL_EQUIPO as readonly string[]).includes(role ?? "");
export const poneMetas = (role: string | null | undefined) => role === "admin";
/** De qué área es cada rol en su propia tarjeta (admin/gerencia no tienen tarjeta propia por defecto). */
export const areaDelRol = (role: string | null | undefined): Area | null => (role === "driver" ? "driver" : role === "warehouse" ? "warehouse" : null);

/** Semanas para la base de la meta, y cuántas hacia atrás se buscan. */
export const SEMANAS_BASE = 4;
export const VENTANA_BASE = 8;
export const MEJORA = 0.1;
/** Cuántas semanas se cargan: la actual + 12 (racha y mejor semana). */
export const SEMANAS_HISTORIA = 13;

// ---------------------------------------------------------------------------------------------------------------------
// Semanas (domingo a sábado)
// ---------------------------------------------------------------------------------------------------------------------

const utc = (dia: string) => Date.parse(dia + "T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** El domingo de la semana de `dia` (YYYY-MM-DD). */
export function domingoDeLaSemana(dia: string): string {
  const t = utc(dia);
  return iso(t - new Date(t).getUTCDay() * 86_400_000);
}
export const sabadoDe = (domingo: string) => iso(utc(domingo) + 6 * 86_400_000);

/** Las últimas `n` semanas (domingos) hasta la de `hoy`, de la más vieja a la más nueva. */
export function semanasHasta(hoy: string, n = SEMANAS_HISTORIA): string[] {
  const actual = utc(domingoDeLaSemana(hoy));
  return Array.from({ length: n }, (_, i) => iso(actual - (n - 1 - i) * 7 * 86_400_000));
}

// ---------------------------------------------------------------------------------------------------------------------
// Meta, mejor semana y racha
// ---------------------------------------------------------------------------------------------------------------------

/** Valor por semana (domingo → cifra; null o ausente = sin dato esa semana). */
export type Serie = ReadonlyMap<string, number | null>;

/** % y conteos, enteros; horas, pallets y paradas por día, a la décima. */
const CON_DECIMA: readonly IdMetrica[] = ["al_pallets", "ch_paradas_dia", "ch_millas"];
const redondea = (m: Metrica, v: number) => (m.unidad === "%" ? Math.min(100, Math.round(v)) : m.unidad === "h" || CON_DECIMA.includes(m.id) ? Math.round(v * 10) / 10 : Math.round(v));

/** La meta calculada para la semana `semana`: null si no hay base suficiente (o la métrica no lleva meta). */
export function metaCalculada(m: Metrica, serie: Serie, semana: string): number | null {
  if (m.sinMeta) return null;
  const previas: number[] = [];
  for (let i = 1; i <= VENTANA_BASE && previas.length < SEMANAS_BASE; i++) {
    const v = serie.get(iso(utc(semana) - i * 7 * 86_400_000));
    if (v != null && Number.isFinite(v)) previas.push(v);
  }
  if (previas.length < SEMANAS_BASE) return null;
  const prom = previas.reduce((s, v) => s + v, 0) / previas.length;
  return redondea(m, prom * (m.mejorSiSube ? 1 + MEJORA : 1 - MEJORA));
}

export const cumple = (m: Metrica, valor: number, meta: number) => (m.mejorSiSube ? valor >= meta : valor <= meta);

export interface Resumen {
  metrica: Metrica;
  /** Esta semana (la que se mira), o null sin dato. */
  actual: number | null;
  meta: number | null;
  /** La meta la puso el admin. */
  metaAMano: boolean;
  /** «Armando tu base»: menos de 4 semanas con dato. */
  sinBase: boolean;
  /** Mejor semana cerrada (antes de la que se mira) y cuál fue. */
  mejor: number | null;
  mejorSemana: string | null;
  racha: number;
  /** La semana que se mira ya cerró (no es la actual). */
  cerrada: boolean;
  /** null = sin veredicto (sin meta, sin dato, o volumen en curso). */
  logrado: boolean | null;
  /** 0–1, para la barra (volumen: avance hacia la meta; tasa: 1 si cumple). */
  avance: number | null;
}

/**
 * El resumen de una métrica de una persona para la semana `semana` (`hoy` decide si ya cerró).
 * `aMano`: la meta que puso el admin (manda sobre la calculada, en todas las semanas).
 */
export function resumenDeMetrica(m: Metrica, serie: Serie, semana: string, hoy: string, aMano?: number | null): Resumen {
  const cerrada = sabadoDe(semana) < hoy;
  const metaDe = (s: string) => (m.sinMeta ? null : aMano != null ? aMano : metaCalculada(m, serie, s));
  const actual = serie.get(semana) ?? null;
  const meta = metaDe(semana);
  let mejor: number | null = null, mejorSemana: string | null = null;
  for (const [s, v] of serie) {
    if (s >= semana || v == null || !Number.isFinite(v)) continue;
    if (mejor == null || (m.mejorSiSube ? v > mejor : v < mejor) || (v === mejor && s > (mejorSemana ?? ""))) { mejor = v; mejorSemana = s; }
  }
  // Racha: de la última semana cerrada hacia atrás.
  let racha = 0;
  const primera = [...serie.keys()].sort()[0];
  for (let s = cerrada ? semana : iso(utc(semana) - 7 * 86_400_000); primera && s >= primera; s = iso(utc(s) - 7 * 86_400_000)) {
    const v = serie.get(s);
    if (v == null) continue;
    const mt = metaDe(s);
    if (mt == null || !cumple(m, v, mt)) break;
    racha++;
  }
  let logrado: boolean | null = null, avance: number | null = null;
  if (meta != null && actual != null) {
    if (m.volumen && !cerrada) { avance = meta > 0 ? Math.min(1, actual / meta) : 1; logrado = actual >= meta ? true : null; }
    else { logrado = cumple(m, actual, meta); avance = logrado ? 1 : m.mejorSiSube ? (meta > 0 ? Math.min(1, actual / meta) : 0) : (actual > 0 ? Math.min(1, meta / actual) : 1); }
  }
  return { metrica: m, actual, meta, metaAMano: aMano != null && !m.sinMeta, sinBase: !m.sinMeta && aMano == null && meta == null, mejor, mejorSemana, racha, cerrada, logrado, avance };
}

// ---------------------------------------------------------------------------------------------------------------------
// Las series de cada área
// ---------------------------------------------------------------------------------------------------------------------

/** De la fila de `kpisDeChoferes` de UNA semana a las cifras de las métricas de chofer. */
export function cifrasDeChofer(k: KpiDeChofer | undefined): Partial<Record<IdMetrica, number | null>> {
  if (!k) return {};
  const diasConParadas = k.detalle.filter((d) => d.paradas > 0).length;
  return {
    ch_paradas: k.paradas || null,
    ch_paradas_dia: k.paradasPorDia,
    ch_a_tiempo: k.aTiempoPct,
    ch_pod: k.podPct,
    ch_min_parada: k.minutosPorParada,
    ch_muerto_dia: k.muertoMin != null && diasConParadas ? Math.round(k.muertoMin / diasConParadas) : null,
    // Fallidas sin paradas ni intento: sin dato (una semana de vacaciones no es «0 fallidas»).
    ch_fallidas: k.paradas > 0 || k.fallidas > 0 ? k.fallidas : null,
    ch_millas: k.paradas ? k.millas : null,
  };
}

export interface EventoDeAlmacen { delivery_id: string; kind: string; created_by: string | null; created_at: string }
export interface OrdenDeAlmacen { id: string; approved_at: string | null; pallets: number; created_at?: string | null }
/** D-1080: una orden creada a menos de 4 h de su recogida no cuenta CONTRA el almacén si no estuvo lista. */
export const UMBRAL_DE_EXCEPCION_MS = 4 * 3_600_000;

const msDe = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
export const mediana = (xs: readonly number[]): number | null => {
  if (!xs.length) return null;
  const o = [...xs].sort((a, b) => a - b), h = Math.floor(o.length / 2);
  return o.length % 2 ? o[h] : (o[h - 1] + o[h]) / 2;
};

/**
 * Las cifras de almacén por persona y semana. La semana es la del día (`diaDe`, el de Texas) de su ÚLTIMO `ready`
 * (la orden es de quien la marcó lista por última vez, como el KPI de entregas). «Tiempo en empezar» va por su PRIMER
 * `fulfilling` de la orden, en la semana de ese evento.
 */
export function seriesDeAlmacen(eventos: readonly EventoDeAlmacen[], ordenes: readonly OrdenDeAlmacen[], diaDe: (iso: string) => string): Map<string, Map<IdMetrica, Map<string, number | null>>> {
  const porOrden = new Map(ordenes.map((o) => [o.id, o]));
  const lista = new Map<string, EventoDeAlmacen>(), recogida = new Map<string, number>(), empieza = new Map<string, EventoDeAlmacen>();
  for (const e of eventos) {
    const t = msDe(e.created_at);
    if (!Number.isFinite(t)) continue;
    if (e.kind === "ready") { const a = lista.get(e.delivery_id); if (!a || t > msDe(a.created_at)) lista.set(e.delivery_id, e); }
    else if (e.kind === "picked_up") { const a = recogida.get(e.delivery_id); if (a == null || t < a) recogida.set(e.delivery_id, t); }
    else if (e.kind === "fulfilling") { const a = empieza.get(e.delivery_id); if (!a || t < msDe(a.created_at)) empieza.set(e.delivery_id, e); }
  }
  type Acc = { listas: number; pallets: number; base: number; aTiempo: number; tarde: number; prep: number[]; resp: number[] };
  const acc = new Map<string, Map<string, Acc>>();
  const de = (p: string, s: string) => {
    let pm = acc.get(p); if (!pm) { pm = new Map(); acc.set(p, pm); }
    let a = pm.get(s); if (!a) { a = { listas: 0, pallets: 0, base: 0, aTiempo: 0, tarde: 0, prep: [], resp: [] }; pm.set(s, a); }
    return a;
  };
  for (const [id, e] of lista) {
    if (!e.created_by) continue;
    const a = de(e.created_by, domingoDeLaSemana(diaDe(e.created_at)));
    const o = porOrden.get(id);
    a.listas++;
    a.pallets += o?.pallets ?? 0;
    const r = recogida.get(id);
    if (r != null) {
      const aTiempo = msDe(e.created_at) < r;
      const exenta = !aTiempo && r - msDe(o?.created_at) < UMBRAL_DE_EXCEPCION_MS;
      if (!exenta) { a.base++; if (aTiempo) a.aTiempo++; else a.tarde++; }
    }
    const ap = msDe(o?.approved_at);
    if (Number.isFinite(ap) && msDe(e.created_at) >= ap) a.prep.push((msDe(e.created_at) - ap) / 3_600_000);
  }
  for (const [id, e] of empieza) {
    if (!e.created_by) continue;
    const ap = msDe(porOrden.get(id)?.approved_at);
    if (!Number.isFinite(ap) || msDe(e.created_at) < ap) continue;
    de(e.created_by, domingoDeLaSemana(diaDe(e.created_at))).resp.push((msDe(e.created_at) - ap) / 60_000);
  }
  const out = new Map<string, Map<IdMetrica, Map<string, number | null>>>();
  for (const [p, semanas] of acc) {
    const series = new Map<IdMetrica, Map<string, number | null>>();
    const pon = (id: IdMetrica, s: string, v: number | null) => { let m = series.get(id); if (!m) { m = new Map(); series.set(id, m); } m.set(s, v); };
    for (const [s, a] of semanas) {
      const activo = a.listas > 0;
      pon("al_listas", s, activo ? a.listas : null);
      pon("al_pallets", s, activo ? Math.round(a.pallets * 10) / 10 : null);
      pon("al_a_tiempo", s, a.base ? Math.round((a.aTiempo / a.base) * 100) : null);
      pon("al_tarde", s, activo ? a.tarde : null);
      const pr = mediana(a.prep), rs = mediana(a.resp);
      pon("al_prep_horas", s, pr == null ? null : Math.round(pr * 10) / 10);
      pon("al_respuesta_min", s, rs == null ? null : Math.round(rs));
    }
    out.set(p, series);
  }
  return out;
}

/** Cuántas metas con veredicto se cumplieron (para la tabla del equipo y el informe). */
export function conteoDeLogros(rs: readonly Resumen[]): { logradas: number; conMeta: number } {
  const juzgadas = rs.filter((r) => r.logrado != null || (r.meta != null && r.actual != null && r.cerrada));
  return { logradas: juzgadas.filter((r) => r.logrado).length, conMeta: juzgadas.length };
}

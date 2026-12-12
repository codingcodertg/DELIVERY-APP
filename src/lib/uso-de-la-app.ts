/**
 * «Uso de la app» y «Precisión de la app» por chofer (D-NEXT, 2026-12-12). El negocio va a pagar un bono con esto, así
 * que cada regla está aquí, escrita, y la pantalla (`/driver-kpis`) la resume en una línea.
 *
 * ÓRDENES ASIGNADAS (el denominador de las dos): órdenes con `assigned_driver` = el chofer, con día (de entrega; si no
 * hay, el de captura, como el resto de los KPI: `inDateRange`) en el periodo, que no son de práctica, y que llegaron a
 * Recogido o Entregado (`stage` picked_up o delivered). Las que nunca salieron (pendientes, anuladas, rechazadas) no
 * tenían nada que marcar y no cuentan.
 *
 * USO = asignadas en las que EL PROPIO CHOFER marcó Recogido o Entregado ÷ asignadas. «Él mismo» = un evento
 * `picked_up` o `delivered` de `order_events` con `created_by` = su usuario (la política de la migración 100 no deja
 * firmar por otro). El resto se separa en «la marcó otra persona» (hay evento con autor, y no es él) y «sin dato» (no
 * hay evento con autor, o su nombre no es de un usuario): ninguno de los dos suma.
 *
 * PRECISIÓN = asignadas que el chofer marcó EN TIEMPO REAL ÷ asignadas. Se juzga UNA marca por orden: la de Entregado
 * si la marcó él; si no, la de Recogido. La hora de la marca es la del toque (`pod_delivered_at` / `pickup_gps_at`, que
 * se guarda al tocar aunque el teléfono esté sin señal); si falta, la del evento. «En tiempo real» =
 *   1. GPS (camión TrackSolid o teléfono, `driver_locations`), el mismo cálculo de «Marcas tardías» y «Reportes de
 *      choferes» (`marca-contra-gps.ts`): tocó estando en la parada o como mucho `MINUTOS_EN_TIEMPO_REAL` después de
 *      que el GPS lo ve salir de ella.
 *   2. Si para esa parada no hay GPS con qué comparar: con su «📍 Llegué» (llegó a recoger / a entregar, el último antes
 *      del toque y sin deshacer): tocó como mucho `MINUTOS_EN_TIEMPO_REAL` después de llegar.
 *   Si el GPS SÍ hay y dice que no paró en esa dirección («no paró ahí»), NO se usa el «Llegué»: no es tiempo real.
 *   Sin GPS y sin «Llegué»: «sin verificar», y no suma (no se puede probar).
 *
 * SEGURIDAD (el bono depende de esto): solo cuenta el evento que abrió cada racha de etapa (`iniciosDeRachas`); la
 * hora del toque del teléfono no se cree si es posterior al evento; y la migración 398 pone hora y autor del servidor y
 * no deja insertar picked_up/delivered sin que la orden esté en esa etapa.
 *
 * Puro: sin base, sin React, sin reloj.
 */
import type { Delivery } from "./types";
import { inDateRange } from "./analytics";
import { MINUTOS_DE_MARCA_TARDIA, type MarcaContraGps } from "./marca-contra-gps";
import { KIND_DESHIZO_LLEGADA_A_ENTREGAR, KIND_DESHIZO_LLEGADA_A_RECOGER, KIND_LLEGO_A_ENTREGAR, KIND_LLEGO_A_RECOGER } from "./acciones-parada";
import { eventosPorOrden, idDelChofer, iniciosDeRachas, normNombre, type EventoDeMarca, type PersonaDeMarca } from "./marcado-por";

/** El umbral de «tiempo real», en minutos. UNO solo para toda la app: el mismo de «Marcas tardías (GPS)». */
export const MINUTOS_EN_TIEMPO_REAL = MINUTOS_DE_MARCA_TARDIA;

export type ComoSeVerifico = "gps" | "llegue";
export type JuicioDeLaOrden =
  | { tipo: "por_el"; enTiempoReal: boolean; como: ComoSeVerifico | null; motivo: "tarde" | "gps_no_paro" | "sin_verificar" | null; minutos: number | null }
  | { tipo: "por_otro" }
  | { tipo: "sin_dato" };

export interface UsoDeChofer {
  chofer: string;
  /** El perfil del chofer (`idDelChofer` sobre `personas`): `null` si el nombre no es de exactamente un perfil. */
  choferId: string | null;
  asignadas: number;
  porEl: number;
  porOtro: number;
  sinDato: number;
  enTiempoReal: number;
  porGps: number;
  porLlegue: number;
  tarde: number;
  sinVerificar: number;
  usoPct: number | null;
  precisionPct: number | null;
}

/** Lo que el GPS sabe de las paradas: la marca contra el GPS (por orden) y las paradas donde el GPS dice que no paró. */
export interface GpsDeParadas {
  marcas: ReadonlyMap<string, readonly MarcaContraGps[]>;
  /** `${ordenId}|${tipo}`: había rastro y el vehículo no paró en esa parada. */
  noParo: ReadonlySet<string>;
}

export interface EntradaUso {
  ordenes: readonly Delivery[];
  eventos: readonly EventoDeMarca[];
  personas: readonly PersonaDeMarca[];
  desde: string;
  hasta: string;
  gps?: GpsDeParadas | null;
}

const KINDS_DE_MARCA = new Set(["picked_up", "delivered"]);
const ms = (iso: string | null | undefined) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : null; };
const pct = (n: number, base: number) => (base > 0 ? Math.round((n / base) * 100) : null);

/** Las órdenes que cuentan como «asignadas» en el periodo. */
export function asignadasDelPeriodo(ordenes: readonly Delivery[], desde: string, hasta: string): Delivery[] {
  return inDateRange([...ordenes], desde, hasta)
    .filter((d) => !!d.assigned_driver?.trim() && !d.is_training && (d.stage === "picked_up" || d.stage === "delivered"));
}

/** La llegada vigente («Llegué») de un tramo antes de `hastaMs`, del chofer: la última que no se deshizo. */
function llegadaAntesDe(evs: readonly EventoDeMarca[], tipo: "P" | "D", choferId: string, hastaMs: number): number | null {
  const llego = tipo === "P" ? KIND_LLEGO_A_RECOGER : KIND_LLEGO_A_ENTREGAR;
  const deshizo = tipo === "P" ? KIND_DESHIZO_LLEGADA_A_RECOGER : KIND_DESHIZO_LLEGADA_A_ENTREGAR;
  let vigente: number | null = null;
  for (const e of evs) {
    const t = ms(e.created_at);
    if (t == null || t > hastaMs) continue;
    if (e.kind === llego && e.created_by === choferId) vigente = t;
    else if (e.kind === deshizo) vigente = null;
  }
  return vigente;
}

/** El juicio de UNA orden asignada. `evs` de más viejo a más nuevo. */
export function juicioDeLaOrden(d: Delivery, evs: readonly EventoDeMarca[], personas: readonly PersonaDeMarca[], gps?: GpsDeParadas | null): JuicioDeLaOrden {
  const choferId = idDelChofer(d.assigned_driver, personas);
  // Solo el evento que de verdad cambió la etapa (el primero de cada racha), uno por cambio: una nota o un evento
  // repetido con el mismo `kind` no cuenta como marca (revisión de seguridad, 2026-12-12).
  const marcas = [...iniciosDeRachas(evs).filter((e) => KINDS_DE_MARCA.has(e.kind)), ...evs.filter((e) => e.kind === "received")];
  if (!choferId) return { tipo: "sin_dato" };
  const propias = marcas.filter((e) => e.created_by === choferId && KINDS_DE_MARCA.has(e.kind));
  if (!propias.length) return marcas.some((e) => !!e.created_by) ? { tipo: "por_otro" } : { tipo: "sin_dato" };

  // La marca que se juzga: Entregado si la marcó él; si no, Recogido. La primera de ese tipo (la que cambió la etapa).
  const entrega = propias.find((e) => e.kind === "delivered");
  const ev = entrega ?? propias.find((e) => e.kind === "picked_up")!;
  const tipo: "P" | "D" = entrega ? "D" : "P";
  // La hora del toque viene del teléfono; el evento, desde la 398, con hora del servidor. Se cree la del toque solo si
  // no es posterior al evento (la cola sin señal escribe el evento DESPUÉS del toque, nunca antes).
  const sello = ms(tipo === "D" ? d.pod_delivered_at : d.pickup_gps_at);
  const delEvento = ms(ev.created_at);
  const toque = sello != null && (delEvento == null || sello <= delEvento) ? sello : delEvento;
  if (toque == null) return { tipo: "por_el", enTiempoReal: false, como: null, motivo: "sin_verificar", minutos: null };

  // 1. GPS.
  const m = gps?.marcas.get(d.id)?.find((x) => x.tipo === tipo);
  if (m && !(m.salidaSinVer && m.retrasoMin > MINUTOS_EN_TIEMPO_REAL)) {
    const ok = m.retrasoMin <= MINUTOS_EN_TIEMPO_REAL;
    return { tipo: "por_el", enTiempoReal: ok, como: "gps", motivo: ok ? null : "tarde", minutos: m.retrasoMin };
  }
  if (gps?.noParo.has(`${d.id}|${tipo}`)) return { tipo: "por_el", enTiempoReal: false, como: "gps", motivo: "gps_no_paro", minutos: null };

  // 2. «Llegué».
  const llegada = llegadaAntesDe(evs, tipo, choferId, toque);
  if (llegada != null) {
    const minutos = Math.round((toque - llegada) / 60_000);
    const ok = minutos <= MINUTOS_EN_TIEMPO_REAL;
    return { tipo: "por_el", enTiempoReal: ok, como: "llegue", motivo: ok ? null : "tarde", minutos };
  }
  return { tipo: "por_el", enTiempoReal: false, como: null, motivo: "sin_verificar", minutos: null };
}

/** Una fila por chofer (por nombre, como `assigned_driver` y los demás KPI). */
export function usoDeLaApp(e: EntradaUso): Map<string, UsoDeChofer> {
  const porOrden = eventosPorOrden(e.eventos);
  const out = new Map<string, UsoDeChofer>();
  for (const d of asignadasDelPeriodo(e.ordenes, e.desde, e.hasta)) {
    const nombre = d.assigned_driver!.trim();
    const clave = [...out.keys()].find((k) => normNombre(k) === normNombre(nombre)) ?? nombre;
    const f = out.get(clave) ?? { chofer: clave, choferId: idDelChofer(clave, e.personas), asignadas: 0, porEl: 0, porOtro: 0, sinDato: 0, enTiempoReal: 0, porGps: 0, porLlegue: 0, tarde: 0, sinVerificar: 0, usoPct: null, precisionPct: null };
    f.asignadas++;
    const j = juicioDeLaOrden(d, porOrden.get(d.id) ?? [], e.personas, e.gps);
    if (j.tipo === "por_otro") f.porOtro++;
    else if (j.tipo === "sin_dato") f.sinDato++;
    else {
      f.porEl++;
      if (j.enTiempoReal) { f.enTiempoReal++; if (j.como === "gps") f.porGps++; else f.porLlegue++; }
      else if (j.motivo === "sin_verificar") f.sinVerificar++;
      else f.tarde++;
    }
    out.set(clave, f);
  }
  for (const f of out.values()) { f.usoPct = pct(f.porEl, f.asignadas); f.precisionPct = pct(f.enTiempoReal, f.asignadas); }
  return out;
}

/** Del informe de «Reportes de choferes» a lo que necesita la precisión. */
export function gpsDeLosInformes(
  informes: readonly { rastro: { fuente: string | null }; paradas: readonly { ordenId: string; tipo: "P" | "D"; motivo: string | null }[] }[],
  marcas: ReadonlyMap<string, readonly MarcaContraGps[]>,
): GpsDeParadas {
  const noParo = new Set<string>();
  for (const inf of informes) {
    if (!inf.rastro.fuente) continue;
    for (const p of inf.paradas) if (p.motivo === "no_paro_ahi") noParo.add(`${p.ordenId}|${p.tipo}`);
  }
  return { marcas, noParo };
}

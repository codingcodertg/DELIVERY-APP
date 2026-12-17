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
 * PRECISIÓN (2026-12-14, versión final de Robert, «Driver KPIs – Phase 1»: «App accuracy = times they updated orders in
 * real time ÷ total assigned orders that they updated») = órdenes que el chofer marcó él mismo EN TIEMPO REAL ÷ órdenes
 * que marcó él mismo (`porEl`, las «lejos» incluidas en el denominador). Sin condición de asistencia.
 *
 * Antes (hasta 2026-12-14): asignadas que el chofer marcó EN TIEMPO REAL ÷ asignadas. Se juzga UNA marca por orden: la de Entregado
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
 * ENDURECIDO (2026-12-14, Ernesto: marcaba recogidas y entregas desde otro sitio, antes de llegar o horas después):
 *   · Se juzgan sus dos marcas (recogida y entrega): la principal sigue siendo la de Entregado (si no, la de Recogido),
 *     pero si la otra se PROBÓ mala (lejos, tarde, el GPS no lo ve ahí), la orden no es tiempo real.
 *   · Antes de mirar la hora, la POSICIÓN del toque (la del teléfono al tocar; si no, el rastro a esa hora): a más de
 *     `METROS_EN_TIEMPO_REAL` (500 m) de la parada, no es tiempo real (motivo «lejos»), ni por GPS ni por «Llegué».
 *     Esto cierra el hueco de «tocó ANTES de llegar» (el retraso contra la salida salía 0) y el del «Llegué» desde lejos.
 *   · (Hasta el 16-dic, USO restaba también las órdenes marcadas lejos: Uso = (porEl − lejos) ÷ asignadas. Eso hacía que
 *     el «marcadas por él» de Uso (p. ej. 122) no fuera el denominador de Precisión (197) y Robert no podía cuadrar las
 *     cifras. Junta del 16-dic: Uso = marcadas por él ÷ asignadas, SIN restar «lejos»; las marcas lejos o tarde solo
 *     bajan la PRECISIÓN. Caso Ernesto: lo marca todo al final del día → Uso 100 %, Precisión ≈ 0.)
 *
 * UNIDAD: la ORDEN. Recogida + entrega de una misma orden = 1. Cuatro órdenes recogidas en la misma tienda = 4, en el
 * numerador y en el denominador por igual (así el % no se mueve por agruparlas).
 *
 * DÍAS LIBRES (16-dic): en un día de vacaciones / enfermedad aprobado (Time Tracker), las órdenes que NO marcó él no
 * cuentan en su contra (salen de `asignadas`); las que sí marcó siguen contando (su trabajo no se borra).
 *   Las ráfagas (varias marcas en el mismo minuto) NO se castigan por sí solas: recoger 4 órdenes en la tienda es normal.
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
import { esDireccionMalaValida } from "./direccion-incorrecta-ventas";
import { KIND_DESHIZO_LLEGADA_A_ENTREGAR, KIND_DESHIZO_LLEGADA_A_RECOGER, KIND_LLEGO_A_ENTREGAR, KIND_LLEGO_A_RECOGER } from "./acciones-parada";
import { eventosPorOrden, idDelChofer, iniciosDeRachas, normNombre, type EventoDeMarca, type PersonaDeMarca } from "./marcado-por";

/** El umbral de «tiempo real», en minutos. UNO solo para toda la app: el mismo de «Marcas tardías (GPS)». */
export const MINUTOS_EN_TIEMPO_REAL = MINUTOS_DE_MARCA_TARDIA;
/**
 * A más de esto de la parada, el toque NO es en tiempo real (2026-12-14). Con la semana del 6 al 12 de dic: los toques
 * buenos de Ernesto y Julio quedan a ≤ 282 m (el GPS del teléfono dentro de una tienda baila); los de «marqué después»
 * a 2.5–27 km. 500 m deja margen a una dirección que cae a una cuadra o un estacionamiento grande, y nada más.
 */
export const METROS_EN_TIEMPO_REAL = 500;

export type ComoSeVerifico = "gps" | "llegue";
/** Por qué una marca no es «en tiempo real». «lejos» = el toque se hizo a más de `METROS_EN_TIEMPO_REAL` de la parada. */
export type MotivoNoTiempoReal = "tarde" | "gps_no_paro" | "sin_verificar" | "lejos";
export type JuicioDeLaOrden =
  | { tipo: "por_el"; enTiempoReal: boolean; como: ComoSeVerifico | null; motivo: MotivoNoTiempoReal | null; minutos: number | null;
      /** Alguna marca suya (recogida o entrega) se hizo, según la posición del propio toque, lejos de la parada. */
      lejos: boolean }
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
  /** Órdenes que él marcó, pero con alguna marca hecha lejos de la parada: suman a Uso (sí la marcó él), no a Precisión. */
  lejos: number;
  /** Órdenes en las que él reportó «Dirección incorrecta» (2026-12-14): fuera de `asignadas`; son falla del vendedor. */
  direccionMala: number;
  /** Órdenes de un día libre suyo (vacaciones / enfermedad aprobadas) que no marcó él: fuera de `asignadas`. */
  enDiaLibre: number;
  usoPct: number | null;
  precisionPct: number | null;
}

/** Lo que el GPS sabe de las paradas: la marca contra el GPS (por orden) y las paradas donde el GPS dice que no paró. */
export interface GpsDeParadas {
  marcas: ReadonlyMap<string, readonly MarcaContraGps[]>;
  /** `${ordenId}|${tipo}`: había rastro y el vehículo no paró en esa parada. */
  noParo: ReadonlySet<string>;
  /** `${ordenId}|${tipo}`: dónde se hizo el toque del propio chofer (posición del teléfono al tocar o, si no, el rastro). */
  toques?: ReadonlyMap<string, { enLaParada: boolean | null; metros: number | null }>;
}

export interface EntradaUso {
  ordenes: readonly Delivery[];
  eventos: readonly EventoDeMarca[];
  personas: readonly PersonaDeMarca[];
  desde: string;
  hasta: string;
  gps?: GpsDeParadas | null;
  /** ¿Ese día (`YYYY-MM-DD`) el chofer (por id de perfil; `null` si no hay uno único) tenía tiempo libre aprobado?
   *  Con `null` debe fallar cerrado (no es día libre). */
  diaLibre?: (choferId: string | null, fecha: string) => boolean;
}

/** El día de una orden en los KPI: el de entrega; si no hay, el de captura (como `inDateRange`). */
export const diaDeLaOrden = (d: Pick<Delivery, "delivery_date" | "input_date" | "created_at">): string =>
  d.delivery_date || d.input_date || d.created_at.slice(0, 10);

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

  // Se juzgan TODAS sus marcas (recogida y entrega, la primera de cada tipo, la que cambió la etapa): la orden es
  // «en tiempo real» solo si todas lo son (2026-12-14: marcar la recogida horas después, ya en casa del cliente, no vale).
  const juicios = (["P", "D"] as const).flatMap((tipo) => {
    const ev = propias.find((e) => e.kind === (tipo === "D" ? "delivered" : "picked_up"));
    return ev ? [juicioDeUnaMarca(d, tipo, ev, evs, choferId, gps)] : [];
  });
  const lejos = juicios.some((j) => j.motivo === "lejos");
  // La principal es la de Entregado si la hay (si no, la de Recogido), como antes. La otra solo tumba la orden si se
  // PROBÓ mala (lejos, tarde o el GPS no la ve ahí): una recogida sin nada con qué compararla no resta.
  const principal = juicios[juicios.length - 1];
  const malaProbada = juicios.find((j) => j !== principal && !j.enTiempoReal && j.motivo !== "sin_verificar");
  const j = principal.enTiempoReal && malaProbada ? malaProbada : principal;
  return { tipo: "por_el", ...j, lejos };
}

type JuicioDeMarca = { enTiempoReal: boolean; como: ComoSeVerifico | null; motivo: MotivoNoTiempoReal | null; minutos: number | null };

function juicioDeUnaMarca(d: Delivery, tipo: "P" | "D", ev: EventoDeMarca, evs: readonly EventoDeMarca[], choferId: string, gps?: GpsDeParadas | null): JuicioDeMarca {
  // La hora del toque viene del teléfono; el evento, desde la 398, con hora del servidor. Se cree la del toque solo si
  // no es posterior al evento (la cola sin señal escribe el evento DESPUÉS del toque, nunca antes).
  const sello = ms(tipo === "D" ? d.pod_delivered_at : d.pickup_gps_at);
  const delEvento = ms(ev.created_at);
  const toque = sello != null && (delEvento == null || sello <= delEvento) ? sello : delEvento;
  if (toque == null) return { enTiempoReal: false, como: null, motivo: "sin_verificar", minutos: null };

  // 0. ¿Dónde estaba al tocar? (2026-12-14, Ernesto.) Si la posición del toque dice que estaba a más de
  // `METROS_EN_TIEMPO_REAL` de la parada, NO es tiempo real, diga lo que diga la hora: así se marcó antes de llegar
  // (el GPS lo ve llegar después) o mucho después, desde otro sitio. Sin posición, se sigue con la hora.
  const pos = gps?.toques?.get(`${d.id}|${tipo}`);
  if (pos?.metros != null && pos.metros > METROS_EN_TIEMPO_REAL) return { enTiempoReal: false, como: "gps", motivo: "lejos", minutos: null };

  // 1. GPS.
  const m = gps?.marcas.get(d.id)?.find((x) => x.tipo === tipo);
  if (m && !(m.salidaSinVer && m.retrasoMin > MINUTOS_EN_TIEMPO_REAL)) {
    const ok = m.retrasoMin <= MINUTOS_EN_TIEMPO_REAL;
    return { enTiempoReal: ok, como: "gps", motivo: ok ? null : "tarde", minutos: m.retrasoMin };
  }
  if (gps?.noParo.has(`${d.id}|${tipo}`)) return { enTiempoReal: false, como: "gps", motivo: "gps_no_paro", minutos: null };

  // 2. «Llegué».
  const llegada = llegadaAntesDe(evs, tipo, choferId, toque);
  if (llegada != null) {
    const minutos = Math.round((toque - llegada) / 60_000);
    const ok = minutos <= MINUTOS_EN_TIEMPO_REAL;
    return { enTiempoReal: ok, como: "llegue", motivo: ok ? null : "tarde", minutos };
  }
  return { enTiempoReal: false, como: null, motivo: "sin_verificar", minutos: null };
}

/** Una fila por chofer (por nombre, como `assigned_driver` y los demás KPI). */
export function usoDeLaApp(e: EntradaUso): Map<string, UsoDeChofer> {
  const porOrden = eventosPorOrden(e.eventos);
  const out = new Map<string, UsoDeChofer>();
  for (const d of asignadasDelPeriodo(e.ordenes, e.desde, e.hasta)) {
    const nombre = d.assigned_driver!.trim();
    const clave = [...out.keys()].find((k) => normNombre(k) === normNombre(nombre)) ?? nombre;
    const f = out.get(clave) ?? { chofer: clave, choferId: idDelChofer(clave, e.personas), asignadas: 0, porEl: 0, porOtro: 0, sinDato: 0, enTiempoReal: 0, porGps: 0, porLlegue: 0, tarde: 0, sinVerificar: 0, lejos: 0, direccionMala: 0, enDiaLibre: 0, usoPct: null, precisionPct: null };
    const evs = porOrden.get(d.id) ?? [];
    // «Dirección incorrecta» reportada por ÉL: no cuenta contra él. Falla cerrado: sin perfil del chofer, cuenta normal.
    if (evs.some((x) => esDireccionMalaValida(x, f.choferId))) { f.direccionMala++; out.set(clave, f); continue; }
    const j = juicioDeLaOrden(d, evs, e.personas, e.gps);
    if (j.tipo !== "por_el" && f.choferId && e.diaLibre?.(f.choferId, diaDeLaOrden(d))) { f.enDiaLibre++; out.set(clave, f); continue; }
    f.asignadas++;
    if (j.tipo === "por_otro") f.porOtro++;
    else if (j.tipo === "sin_dato") f.sinDato++;
    else {
      f.porEl++;
      if (j.lejos) f.lejos++;
      if (j.enTiempoReal) { f.enTiempoReal++; if (j.como === "gps") f.porGps++; else f.porLlegue++; }
      else if (j.motivo === "sin_verificar") f.sinVerificar++;
      else if (j.motivo !== "lejos") f.tarde++;
    }
    out.set(clave, f);
  }
  for (const f of out.values()) { f.usoPct = pct(f.porEl, f.asignadas); f.precisionPct = pct(f.enTiempoReal, f.porEl); }
  return out;
}

/** Del informe de «Reportes de choferes» a lo que necesita la precisión. */
export function gpsDeLosInformes(
  informes: readonly { rastro: { fuente: string | null }; paradas: readonly { ordenId: string; tipo: "P" | "D"; motivo: string | null; toque?: { enLaParada: boolean | null; metros: number | null } | null; toqueDeOtraPersona?: boolean }[] }[],
  marcas: ReadonlyMap<string, readonly MarcaContraGps[]>,
): GpsDeParadas {
  const noParo = new Set<string>();
  const toques = new Map<string, { enLaParada: boolean | null; metros: number | null }>();
  for (const inf of informes) {
    for (const p of inf.paradas) if (p.toque && !p.toqueDeOtraPersona) toques.set(`${p.ordenId}|${p.tipo}`, { enLaParada: p.toque.enLaParada, metros: p.toque.metros });
    if (!inf.rastro.fuente) continue;
    for (const p of inf.paradas) if (p.motivo === "no_paro_ahi") noParo.add(`${p.ordenId}|${p.tipo}`);
  }
  return { marcas, noParo, toques };
}

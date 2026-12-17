/**
 * «KPIs de choferes» (Entregas → /driver-kpis, admin y logística). El dueño: «finish the drivers KPIs».
 *
 * Por chofer y por rango de fechas (día de entrega): días trabajados, entregas, pallets, millas, a tiempo, paradas por
 * día, minutos por parada, POD completo, fallidas, incidentes y tiempo muerto entre paradas, más su día a día y la
 * comparación con el periodo anterior. Puro: sin base, sin React; las fechas entran como texto y los instantes como ISO.
 *
 * Reglas (cada una sale de datos que ya existen; lo que no tiene dato sale `null` y la pantalla pinta «—»):
 *  - Una **parada** es una orden entregada (cliente o traslado). Las **entregas** son solo las de cliente
 *    (`esTraslado`, igual que el Panel); los traslados suman paradas, millas y pallets.
 *  - **Millas**: `route_miles` de sus paradas × 2 (ida y vuelta, como el cupo del calendario).
 *  - **A tiempo**: solo entregas a cliente con hora de POD (`pod_delivered_at`) y fecha: POD ≤ fin de la ventana
 *    (`promisedDue`). Sin POD no cuenta (una «entregada ya» del admin no tiene hora real). La base se enseña.
 *  - **POD completo**: entregada con foto o firma (hoy casi todo es foto: la firma no se está usando).
 *  - **Minutos por parada**: por día, de la primera marca (recogida GPS o POD) a la última POD, ÷ paradas del día.
 *  - **Tiempo muerto**: por día, la suma de los huecos entre marcas consecutivas que pasan de `HUECO_MUERTO_MIN`.
 *    Es una estimación (llegada/salida casi no se marcan); el umbral lo confirma el dueño.
 *  - **Fallidas**: sus órdenes rechazadas + las que tuvieron que volver a entregarse (otra orden con `redelivery_of`
 *    apuntando a una suya). **Incidentes**: `driver_incidents` por nombre y fecha, con su costo.
 *  - **Días trabajados**: días con al menos una parada o un turno fichado.
 *  - **Efficiency** (Robert, «Driver KPIs – Phase 1»; volteada por el dueño 2026-12-14): por día, minutos esperados ÷
 *    minutos reales. MÁS ALTO = MEJOR (100 % = lo esperado). Esperados = Σ por parada: manejo planeado (`route_duration`,
 *    recogida → entrega; si falta, estimado: línea recta × 1.41 ÷ 39.5 mph) + pallets × 7 (cliente) o × 6 (intertienda)
 *    + 5. Reales = GPS (camión del día o teléfono, `eficiencia-gps.ts`): de que sale de la primera recogida a que acaba
 *    la última entrega (o el fin del turno). Sin GPS ese día, sin puntaje: las marcas no cuentan. El total = Σ esperados
 *    ÷ Σ reales de los días con puntaje. Constantes: `metas-de-choferes.ts`.
 */
import type { Delivery, DriverIncident, DriverShift } from "./types";
import type { OrderTypeRules } from "./required";
import { inDateRange, promisedDue } from "./analytics";
import { esTraslado } from "./traslados-de-chofer";
import { conteoDeFotos } from "./columnas-de-la-lista";
import { sumaMillas } from "./totales";
import { palletsDeLaOrden, sumaPallets } from "./pallets";
import { manejoEstimadoMin, MAX_MIN_REALES_DEL_DIA, minutosDeManejo, minutosEsperados, puntajeDeEficiencia } from "./metas-de-choferes";
import type { TiempoGpsDelDia } from "./eficiencia-gps";

/** Un hueco entre dos marcas del día más largo que esto cuenta como tiempo muerto (propuesto; lo confirma el dueño). */
export const HUECO_MUERTO_MIN = 45;

export interface DiaDeChofer {
  fecha: string;
  paradas: number;
  entregas: number;
  traslados: number;
  pallets: number;
  millas: number;
  aTiempo: number;
  baseATiempo: number;
  podCompletas: number;
  /** Primera marca y última POD del día (ISO), si hay. */
  primera: string | null;
  ultima: string | null;
  minutosPorParada: number | null;
  muertoMin: number | null;
  fallidas: number;
  incidentes: number;
  turno: boolean;
  /** Efficiency: minutos esperados y reales (GPS) del día, y el puntaje (null si falta alguno). */
  esperadosMin: number | null;
  realesMin: number | null;
  eficiencia: number | null;
  /** De dónde salen los reales: el rastro del camión o del teléfono; «turno» si el fin es el del turno fichado. */
  fuenteReal: "camion" | "telefono" | null;
  finPorTurno: boolean;
  /** Paradas cuyo manejo planeado se estimó (sin `route_duration`). */
  manejoEstimado: number;
  /** Día libre aprobado (vacaciones / enfermedad, Time Tracker): no cuenta en «Días» si no trabajó. */
  libre: boolean;
}

export interface KpiDeChofer {
  chofer: string;
  /** El perfil del chofer, si `idDe` se dio y el nombre es de UN solo perfil; si no, `null`. */
  choferId: string | null;
  dias: number;
  entregas: number;
  traslados: number;
  paradas: number;
  pallets: number;
  millas: number;
  aTiempoPct: number | null;
  baseATiempo: number;
  paradasPorDia: number | null;
  minutosPorParada: number | null;
  podPct: number | null;
  fallidas: number;
  incidentes: number;
  costoIncidentes: number;
  muertoMin: number | null;
  /** Efficiency del periodo: Σ reales ÷ Σ esperados de los días con puntaje. */
  eficiencia: number | null;
  diasConEficiencia: number;
  /** Días con paradas (los que podrían tener puntaje). */
  diasConParadas: number;
  /** Días libres aprobados en el rango (vacaciones / enfermedad). */
  diasLibres: number;
  detalle: DiaDeChofer[];
}

export interface EntradaKpiChoferes {
  /** Todas las órdenes que se tengan (las del rango se filtran aquí; las demás sirven para ligar reentregas). */
  ordenes: readonly Delivery[];
  turnos: readonly DriverShift[];
  incidentes: readonly DriverIncident[];
  /** id de perfil → nombre (el de `assigned_driver`). */
  nombrePorId: (id: string) => string | undefined;
  desde: string;
  hasta: string;
  reglas?: OrderTypeRules;
  /** Día local (`YYYY-MM-DD`) de un instante; por defecto, el del navegador. */
  diaLocal?: (ms: number) => string;
  /** Nombre → id de perfil, o `null` si no es de exactamente un perfil (p. ej. `idDelChofer`). */
  idDe?: (nombre: string) => string | null;
  /** Efficiency: los tiempos del GPS por `chofer|fecha` (`tiemposGpsPorDia`). Sin esto, ningún día tiene puntaje. */
  gps?: ReadonlyMap<string, TiempoGpsDelDia>;
  /** Tiendas con coordenadas: el sitio de recogida de una orden sin `pickup_lat` (por `pickup_name` o `store`). */
  tiendas?: readonly { name: string; lat?: number | null; lng?: number | null }[];
  /** Días libres aprobados por chofer (id del perfil → fechas `YYYY-MM-DD`), de Time Tracker (vacaciones / enfermedad).
   *  Se busca con `idDe(nombre)`; sin id único, falla cerrado (ningún día libre). */
  diasLibres?: ReadonlyMap<string, ReadonlySet<string>>;
}

/** Manejo planeado de UNA orden: `route_duration`; si falta, el estimado por línea recta. Sin coordenadas, null. */
export function manejoDeLaOrden(d: Delivery, tiendas: EntradaKpiChoferes["tiendas"] = []): { min: number | null; estimado: boolean } {
  const plan = minutosDeManejo(d.route_duration);
  if (plan != null) return { min: plan, estimado: false };
  const num = (x: unknown) => (x == null || x === "" ? NaN : Number(x));
  const tienda = (tiendas ?? []).find((s) => s.name === d.pickup_name) ?? (tiendas ?? []).find((s) => s.name === d.store);
  const a = Number.isFinite(num(d.pickup_lat)) && Number.isFinite(num(d.pickup_lng)) ? { lat: num(d.pickup_lat), lng: num(d.pickup_lng) }
    : tienda && Number.isFinite(num(tienda.lat)) && Number.isFinite(num(tienda.lng)) ? { lat: num(tienda.lat), lng: num(tienda.lng) } : null;
  const b = Number.isFinite(num(d.delivery_lat)) && Number.isFinite(num(d.delivery_lng)) ? { lat: num(d.delivery_lat), lng: num(d.delivery_lng) } : null;
  return a && b ? { min: manejoEstimadoMin(a, b), estimado: true } : { min: null, estimado: false };
}

const diaDelNavegador = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);
const pct = (n: number, base: number) => (base > 0 ? Math.round((n / base) * 100) : null);

/** Minutos por parada y tiempo muerto de un día, a partir de sus marcas. */
export function tiemposDelDia(marcas: readonly number[], paradas: number): { minutosPorParada: number | null; muertoMin: number | null; primera: number | null; ultima: number | null } {
  const t = marcas.filter(Number.isFinite).sort((a, b) => a - b);
  if (t.length < 2 || paradas < 1) return { minutosPorParada: null, muertoMin: null, primera: t[0] ?? null, ultima: t[t.length - 1] ?? null };
  const span = (t[t.length - 1] - t[0]) / 60_000;
  let muerto = 0;
  for (let i = 1; i < t.length; i++) {
    const hueco = (t[i] - t[i - 1]) / 60_000;
    if (hueco > HUECO_MUERTO_MIN) muerto += hueco;
  }
  return { minutosPorParada: span > 0 ? Math.round(span / paradas) : null, muertoMin: Math.round(muerto), primera: t[0], ultima: t[t.length - 1] };
}

/** Una fila por chofer con actividad en el rango (parada, orden asignada, turno o incidente). */
export function kpisDeChoferes(e: EntradaKpiChoferes): KpiDeChofer[] {
  const diaLocal = e.diaLocal ?? diaDelNavegador;
  const delRango = inDateRange([...e.ordenes], e.desde, e.hasta).filter((d) => !!d.assigned_driver && !d.is_training);
  const porId = new Map(e.ordenes.map((d) => [d.id, d]));

  type Acc = { porDia: Map<string, Delivery[]>; rechazadas: Map<string, number>; reentregas: Map<string, number>; turnos: Set<string>; finDeTurno: Map<string, number>; incidentes: Map<string, number>; costo: number };
  const accs = new Map<string, Acc>();
  const acc = (n: string) => {
    let a = accs.get(n);
    if (!a) { a = { porDia: new Map(), rechazadas: new Map(), reentregas: new Map(), turnos: new Set(), finDeTurno: new Map(), incidentes: new Map(), costo: 0 }; accs.set(n, a); }
    return a;
  };
  const suma = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

  for (const d of delRango) {
    const n = d.assigned_driver!;
    const dia = d.delivery_date || d.input_date || d.created_at.slice(0, 10);
    if (d.stage === "rejected") { suma(acc(n).rechazadas, dia); continue; }
    if (d.stage !== "delivered") { acc(n); continue; }
    const a = acc(n);
    const lista = a.porDia.get(dia) ?? [];
    lista.push(d);
    a.porDia.set(dia, lista);
  }
  // Reentregas: se cargan al chofer de la orden ORIGINAL, en el día de la original.
  for (const d of e.ordenes) {
    if (!d.redelivery_of) continue;
    const o = porId.get(d.redelivery_of);
    if (!o?.assigned_driver) continue;
    const dia = o.delivery_date || o.input_date || o.created_at.slice(0, 10);
    if (dia < e.desde || dia > e.hasta) continue;
    suma(acc(o.assigned_driver).reentregas, dia);
  }
  for (const t of e.turnos) {
    const n = e.nombrePorId(t.driver_id);
    const m = ms(t.started_at);
    if (!n || !Number.isFinite(m)) continue;
    const dia = diaLocal(m);
    if (dia < e.desde || dia > e.hasta) continue;
    acc(n).turnos.add(dia);
    const fin = ms(t.ended_at);
    if (Number.isFinite(fin)) acc(n).finDeTurno.set(dia, Math.max(fin, acc(n).finDeTurno.get(dia) ?? 0));
  }
  for (const i of e.incidentes) {
    if (!i.driver_name || i.incident_date < e.desde || i.incident_date > e.hasta) continue;
    const a = acc(i.driver_name);
    suma(a.incidentes, i.incident_date);
    a.costo += Number(i.cost) || 0;
  }

  return [...accs.entries()].map(([chofer, a]): KpiDeChofer => {
    const idLibre = e.idDe?.(chofer) ?? null;
    const libres = [...((idLibre ? e.diasLibres?.get(idLibre) : undefined) ?? [])].filter((f) => f >= e.desde && f <= e.hasta);
    const fechas = new Set<string>([...a.porDia.keys(), ...a.turnos, ...a.rechazadas.keys(), ...a.reentregas.keys(), ...a.incidentes.keys(), ...libres]);
    const detalle: DiaDeChofer[] = [...fechas].sort().map((fecha) => {
      const paradas = a.porDia.get(fecha) ?? [];
      const clientes = paradas.filter((d) => !esTraslado(d.order_type, e.reglas));
      let aTiempo = 0, base = 0;
      for (const d of clientes) {
        const due = promisedDue(d), hecho = ms(d.pod_delivered_at);
        if (due == null || !Number.isFinite(hecho)) continue;
        base++;
        if (hecho <= due) aTiempo++;
      }
      const marcas = paradas.flatMap((d) => [ms(d.pickup_gps_at), ms(d.pod_delivered_at)]);
      const t = tiemposDelDia(marcas, paradas.length);
      const manejos = paradas.map((d) => manejoDeLaOrden(d, e.tiendas));
      const porParada = paradas.map((d, i) => minutosEsperados({ manejoMin: manejos[i].min, pallets: palletsDeLaOrden(d), intertienda: esTraslado(d.order_type, e.reglas) }));
      const esperadosMin = paradas.length && porParada.every((x) => x != null) ? Math.round(porParada.reduce((s: number, x) => s + x!, 0)) : null;
      const g = paradas.length ? e.gps?.get(`${chofer}|${fecha}`) : undefined;
      const finTurno = a.finDeTurno.get(fecha);
      const finReal = g ? (g.fin ?? (finTurno != null && finTurno > g.inicio ? finTurno : null)) : null;
      const realesMin = g && finReal != null && finReal - g.inicio <= MAX_MIN_REALES_DEL_DIA * 60_000 ? Math.round((finReal - g.inicio) / 60_000) : null;
      return {
        fecha,
        paradas: paradas.length,
        entregas: clientes.length,
        traslados: paradas.length - clientes.length,
        pallets: sumaPallets(paradas),
        millas: sumaMillas(paradas, (d) => (d.route_miles == null ? null : Number(d.route_miles) * 2)),
        aTiempo,
        baseATiempo: base,
        podCompletas: paradas.filter((d) => !!d.pod_signature || conteoDeFotos(d) > 0).length,
        primera: t.primera == null ? null : new Date(t.primera).toISOString(),
        ultima: t.ultima == null ? null : new Date(t.ultima).toISOString(),
        minutosPorParada: t.minutosPorParada,
        muertoMin: t.muertoMin,
        fallidas: (a.rechazadas.get(fecha) ?? 0) + (a.reentregas.get(fecha) ?? 0),
        incidentes: a.incidentes.get(fecha) ?? 0,
        turno: a.turnos.has(fecha),
        esperadosMin,
        realesMin,
        eficiencia: puntajeDeEficiencia(esperadosMin, realesMin),
        fuenteReal: realesMin != null && g ? g.fuente : null,
        finPorTurno: realesMin != null && !!g && g.fin == null,
        manejoEstimado: manejos.filter((m) => m.estimado).length,
        libre: libres.includes(fecha),
      };
    });
    const tot = (f: (x: DiaDeChofer) => number) => detalle.reduce((s, x) => s + f(x), 0);
    const paradas = tot((x) => x.paradas);
    const dias = detalle.filter((x) => x.paradas > 0 || x.turno).length;
    const diasConParadas = detalle.filter((x) => x.paradas > 0).length;
    const conTiempo = detalle.filter((x) => x.minutosPorParada != null);
    const paradasConTiempo = conTiempo.reduce((s, x) => s + x.paradas, 0);
    const baseATiempo = tot((x) => x.baseATiempo);
    const conEf = detalle.filter((x) => x.eficiencia != null);
    return {
      chofer,
      choferId: e.idDe?.(chofer) ?? null,
      dias,
      entregas: tot((x) => x.entregas),
      traslados: tot((x) => x.traslados),
      paradas,
      pallets: Math.round(tot((x) => x.pallets) * 10) / 10,
      millas: Math.round(tot((x) => x.millas) * 10) / 10,
      aTiempoPct: pct(tot((x) => x.aTiempo), baseATiempo),
      baseATiempo,
      paradasPorDia: diasConParadas ? Math.round((paradas / diasConParadas) * 10) / 10 : null,
      // Ponderado por paradas: el día largo pesa lo que pesa.
      minutosPorParada: paradasConTiempo ? Math.round(conTiempo.reduce((s, x) => s + x.minutosPorParada! * x.paradas, 0) / paradasConTiempo) : null,
      podPct: pct(tot((x) => x.podCompletas), paradas),
      fallidas: tot((x) => x.fallidas),
      incidentes: tot((x) => x.incidentes),
      costoIncidentes: Math.round(a.costo * 100) / 100,
      muertoMin: conTiempo.length ? conTiempo.reduce((s, x) => s + (x.muertoMin ?? 0), 0) : null,
      eficiencia: puntajeDeEficiencia(conEf.reduce((s, x) => s + x.esperadosMin!, 0) || null, conEf.reduce((s, x) => s + x.realesMin!, 0) || null),
      diasConEficiencia: conEf.length,
      diasConParadas,
      diasLibres: libres.length,
      detalle,
    };
  }).sort((x, y) => y.paradas - x.paradas || x.chofer.localeCompare(y.chofer));
}

/** Cambio contra el periodo anterior: diferencia absoluta, o `null` si falta alguno de los dos. */
export function cambio(actual: number | null | undefined, anterior: number | null | undefined): number | null {
  if (actual == null || anterior == null) return null;
  return Math.round((actual - anterior) * 10) / 10;
}

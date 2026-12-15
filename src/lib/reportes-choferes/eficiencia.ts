import { metros, millasDelRastro, posicionEn, type LatLng, type Rastro } from "./rastro";
import { vale, visitasA, type Visita } from "./visitas";
import type { InformeDelDia } from "./dia";

/**
 * «Eficiencia del día» (KPIs de choferes): una fila por chofer y día, y la detección de recogidas que el chofer no marcó.
 *
 * Las reglas del dueño (2026-12-15), con sus números:
 *   1. **Llegó** a un sitio (tienda o cliente) = estuvo a 150 m o menos (`RADIO_LLEGO_M`) durante 2 minutos o más
 *      (`PERMANENCIA_LLEGO_S`). Aquí NO vale el toque del chofer para confirmar una pasada más corta, ni se amplía a 300 m
 *      (eso lo hace el informe del día para otras cosas): solo el GPS.
 *   2. **Tiempo en tienda** = la suma de las visitas a TODAS las tiendas de Ajustes, sea cual sea el motivo. Dos tiendas
 *      cercanas cuyas visitas se pisan cuentan una vez (se unen los ratos).
 *   4. **Millas**: las del GPS (dentro del tiempo en ruta; sin tiempo en ruta, las del día) y las del plan, en columnas
 *      separadas. Con un rastro ESCASO (`informe.rastro.escaso`) no se dan millas GPS.
 *   5. **Tiempo en ruta** = de la PRIMERA salida de una tienda a la vuelta final a una tienda (la última visita, si el
 *      rastro acaba ahí); si no vuelve —o recargó y salió otra vez—, hasta el final del rastro.
 *   6. Sin camión, el teléfono (lo elige `eligeRastro`); sin ninguno, «sin GPS».
 *
 * Puro: sin base, sin red, sin reloj.
 */

export const RADIO_LLEGO_M = 150;
export const PERMANENCIA_LLEGO_S = 120;
/** Dos sitios a menos de esto son el mismo (como en el informe del día). */
export const MISMO_SITIO_M = 75;
/** Un punto de recogida a menos de esto de una tienda de Ajustes ES esa tienda. */
export const CERCA_DE_TIENDA_M = 200;
/** Decisión 3 (supuesto: el dueño no dio el número): minutos tras salir del círculo de la tienda antes de marcar solo. */
export const MINUTOS_PARA_AUTOMARCAR = 10;
/** Con plan: la recogida planeada de la orden cae en la visita si está entre una hora antes de llegar y 30 min después de salir. */
export const ANTES_DEL_PLAN_MS = 60 * 60_000, DESPUES_DEL_PLAN_MS = 30 * 60_000;
/** Lo que marca la nota del evento `picked_up` puesto por el servidor. Se busca con `like '[GPS auto]%'`. */
export const NOTA_AUTO_GPS = "[GPS auto]";
/** El aviso (campana + teléfono) al chofer y a logística cuando el servidor marca una recogida por GPS. */
export const KIND_RECOGIDA_AUTO_GPS = "recogida_auto_gps";

export type FuenteDeEficiencia = "camion" | "telefono" | "sin_gps";

export interface FilaDeEficiencia {
  fecha: string; choferId: string | null; chofer: string;
  fuente: FuenteDeEficiencia; camion: string | null;
  /** Minutos dentro de alguna tienda (suma de visitas, sin contar dos veces lo que se pisa). */
  minTienda: number | null; visitasTienda: number;
  /** Minutos de la primera salida de tienda a la vuelta (o al fin del rastro). */
  minRuta: number | null; salida: number | null; regreso: number | null; volvio: boolean;
  millasGps: number | null; millasPlan: number | null;
  /** Minutos en los sitios de entrega (no tiendas), con la misma regla de «llegó». */
  minEntregas: number | null; entregasConVisita: number; entregas: number;
  palletsRecogidos: number; palletsEntregados: number;
  pickupsAuto: number;
  escaso: boolean;
}

export interface Intervalo { desde: number; hasta: number }

/** Las visitas que cuentan como «llegó»: 150 m y 2 minutos, sin toques. */
export function visitasQueCuentan(rastro: Rastro, sitio: LatLng): Visita[] {
  return visitasA(rastro, sitio, { radioM: RADIO_LLEGO_M }).filter((v) => vale(v, [], PERMANENCIA_LLEGO_S));
}

/** Une ratos que se pisan y devuelve la lista ordenada. */
export function uneIntervalos(xs: readonly Intervalo[]): Intervalo[] {
  const ord = xs.filter((x) => x.hasta >= x.desde).slice().sort((a, b) => a.desde - b.desde);
  const out: Intervalo[] = [];
  for (const x of ord) {
    const u = out[out.length - 1];
    if (u && x.desde <= u.hasta) u.hasta = Math.max(u.hasta, x.hasta); else out.push({ ...x });
  }
  return out;
}

const minutosDe = (xs: readonly Intervalo[]) => Math.round(xs.reduce((s, x) => s + (x.hasta - x.desde), 0) / 60_000);

/** Los sitios distintos de una lista de puntos (a menos de 75 m, el mismo). */
function sitiosDistintos(ps: readonly LatLng[]): LatLng[] {
  const out: LatLng[] = [];
  for (const p of ps) if (Number.isFinite(p.lat) && Number.isFinite(p.lng) && !out.some((s) => metros(s, p) <= MISMO_SITIO_M)) out.push(p);
  return out;
}

export interface EntradaDeEficiencia {
  informe: InformeDelDia;
  rastro: Rastro | null;
  tiendas: readonly { name: string; lat: number; lng: number }[];
  /** Pallets de cada orden (`palletsDeLaOrden`). */
  pallets: ReadonlyMap<string, number>;
  /** Cuántas recogidas de ese chofer y día marcó el servidor por GPS. */
  pickupsAuto?: number;
}

/** La fila de un chofer en un día. */
export function eficienciaDelDia(e: EntradaDeEficiencia): FilaDeEficiencia {
  const { informe } = e;
  const rastro = e.rastro && e.rastro.puntos.length ? e.rastro : null;
  const recogidas = new Set(informe.paradas.filter((p) => p.tipo === "P" && p.hecha).map((p) => p.ordenId));
  const entregadas = new Set(informe.paradas.filter((p) => p.tipo === "D" && p.hecha).map((p) => p.ordenId));
  const suma = (ids: Set<string>) => Math.round([...ids].reduce((s, id) => s + (e.pallets.get(id) ?? 0), 0) * 10) / 10;
  const entregasD = informe.paradas.filter((p) => p.tipo === "D");
  const base: FilaDeEficiencia = {
    fecha: informe.fecha, choferId: informe.choferId, chofer: informe.chofer,
    fuente: rastro ? rastro.fuente : "sin_gps", camion: rastro?.fuente === "camion" ? informe.rastro.camion : null,
    minTienda: null, visitasTienda: 0, minRuta: null, salida: null, regreso: null, volvio: false,
    millasGps: null, millasPlan: informe.plan.millas, minEntregas: null, entregasConVisita: 0, entregas: entregasD.length,
    palletsRecogidos: suma(recogidas), palletsEntregados: suma(entregadas), pickupsAuto: e.pickupsAuto ?? 0, escaso: informe.rastro.escaso,
  };
  if (!rastro) return base;

  // 2. Tiempo en tienda: todas las tiendas de Ajustes.
  const enTienda: Intervalo[] = [];
  for (const s of e.tiendas) {
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
    for (const v of visitasQueCuentan(rastro, s)) enTienda.push({ desde: v.llegada, hasta: v.salida });
  }
  const tiendaUnida = uneIntervalos(enTienda);
  base.minTienda = minutosDe(tiendaUnida);
  base.visitasTienda = tiendaUnida.length;

  // 5. Tiempo en ruta: de la primera salida de tienda a la última vuelta a una tienda (o al fin del rastro).
  const fin = rastro.puntos[rastro.puntos.length - 1].t;
  const primera = tiendaUnida[0];
  if (primera && primera.hasta < fin) {
    const salida = primera.hasta;
    // La vuelta es la última visita a una tienda SI ahí se quedó (acaba con el rastro). Si de ella volvió a salir —recargó
    // a medio día y sigue en su segundo viaje—, aún no ha vuelto: cuenta hasta el final del rastro.
    const ultima = tiendaUnida[tiendaUnida.length - 1];
    const volvio = ultima !== primera && ultima.hasta >= fin;
    const regreso = volvio ? ultima.desde : fin;
    base.salida = salida; base.regreso = regreso; base.volvio = volvio;
    base.minRuta = Math.max(0, Math.round((regreso - salida) / 60_000));
  }

  // 4. Millas del GPS (no con un rastro escaso: no se inventan millas).
  if (!informe.rastro.escaso) base.millasGps = base.salida != null ? millasDelRastro(rastro, base.salida, base.regreso) : millasDelRastro(rastro);

  // Minutos en entregas: los sitios de entrega que no son tienda.
  const sitios = sitiosDistintos(entregasD.filter((p) => !p.esTienda && p.lat != null && p.lng != null).map((p) => ({ lat: p.lat!, lng: p.lng! })));
  const enEntrega: Intervalo[] = [];
  const conVisita = new Set<number>();
  sitios.forEach((s, i) => { for (const v of visitasQueCuentan(rastro, s)) { enEntrega.push({ desde: v.llegada, hasta: v.salida }); conVisita.add(i); } });
  base.minEntregas = minutosDe(uneIntervalos(enEntrega));
  base.entregasConVisita = entregasD.filter((p) => p.lat != null && p.lng != null && !p.esTienda
    && sitios.some((s, i) => conVisita.has(i) && metros(s, { lat: p.lat!, lng: p.lng! }) <= MISMO_SITIO_M)).length;
  return base;
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Recogidas no marcadas
// ---------------------------------------------------------------------------------------------------------------

export interface OrdenPorRecoger {
  id: string;
  /** Dónde se recoge (el pin de la orden o su tienda). Solo cuentan las que caen en una tienda de Ajustes. */
  recogida: LatLng | null;
  /** La hora (ms) planeada de su recogida hoy, si el plan la tiene. */
  etaRecogida: number | null;
}

export interface RecogidaSinMarcar { ordenId: string; tienda: string; llegada: number; salida: number; posicion: LatLng }

/**
 * Las órdenes que el chofer debía recoger (en etapa «ready», asignadas a él, para hoy) en una tienda donde el GPS lo
 * vio llegar (150 m, 2 min) y de la que salió hace `MINUTOS_PARA_AUTOMARCAR` o más sin marcarlas.
 *
 * Qué visita es la de cada orden — para no marcar las de un SEGUNDO viaje que se quedaron en la tienda:
 *   · con hora planeada de recogida: la visita en la que cae (de 1 h antes de llegar a 30 min después de salir);
 *   · sin plan: una visita en la que el chofer SÍ marcó otra recogida él mismo (señal de que cargó ahí).
 * Si nada de eso, no se marca (mejor un aviso de menos que una recogida inventada).
 */
export function recogidasSinMarcar(e: {
  rastro: Rastro | null;
  tiendas: readonly { name: string; lat: number; lng: number }[];
  ordenes: readonly OrdenPorRecoger[];
  /** Horas (ms) de las recogidas que el propio chofer marcó hoy. */
  recogidasPropias: readonly number[];
  ahora: number;
}): RecogidaSinMarcar[] {
  const rastro = e.rastro && e.rastro.puntos.length ? e.rastro : null;
  if (!rastro) return [];
  const espera = MINUTOS_PARA_AUTOMARCAR * 60_000;
  const cache = new Map<string, Visita[]>();
  const out: RecogidaSinMarcar[] = [];
  for (const o of e.ordenes) {
    if (!o.recogida) continue;
    let tienda: { name: string; lat: number; lng: number } | null = null, mejor = Infinity;
    for (const s of e.tiendas) {
      const d = metros(s, o.recogida);
      if (d <= CERCA_DE_TIENDA_M && d < mejor) { mejor = d; tienda = s; }
    }
    if (!tienda) continue;
    let vs = cache.get(tienda.name);
    if (!vs) { vs = visitasQueCuentan(rastro, tienda); cache.set(tienda.name, vs); }
    // Salió (se le vio fuera después) y hace ya el rato de espera.
    const terminadas = vs.filter((v) => !v.seQuedo && e.ahora - v.salida >= espera);
    const eta = o.etaRecogida;
    const visita = eta != null
      ? terminadas.find((v) => eta >= v.llegada - ANTES_DEL_PLAN_MS && eta <= v.salida + DESPUES_DEL_PLAN_MS)
      : terminadas.find((v) => e.recogidasPropias.some((t) => t >= v.llegada - 5 * 60_000 && t <= v.salida + 5 * 60_000));
    if (!visita) continue;
    out.push({ ordenId: o.id, tienda: tienda.name, llegada: visita.llegada, salida: visita.salida, posicion: posicionEn(rastro, visita.salida) ?? { lat: tienda.lat, lng: tienda.lng } });
  }
  return out;
}

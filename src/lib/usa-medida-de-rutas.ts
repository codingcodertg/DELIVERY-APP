"use client";

import { useEffect, useRef, useState } from "react";
import { claveDelRegreso, MINUTOS_DE_LA_PARADA_R, regresoPendiente, tiendaDelRegreso } from "./cambio-con-regreso";
import { ahoraDelNegocio, enOrdenDeEjecucion, fmtReloj, relojDeLaRuta, type CamionDelReloj, type CoordenadasDelReloj, type MotivoSinHora, type OrdenDelReloj, type PuntoDelReloj } from "./salida-de-la-medida";
import { serviceMin, RELOAD_MIN } from "@/lib/trip-timing";
import { MEDIDA_FALLIDA, cuerpoDeLaMedida, firmaDeLaMedida, siguienteMedida, type EstadoDeLaMedida } from "@/lib/medida-de-ruta";
import { minutosEnCadaParada } from "@/lib/optimiza-la-ruta";
import { cargaDeLaOrdenMin, cargaFijaDeTienda, descargaDeLaOrdenMin } from "@/lib/tiempos-de-servicio";
import type { ParadaDeLaLista } from "@/lib/lista-unica";
import type { NamedLocation } from "@/lib/types";

/**
 * La MEDIDA de las rutas del día —millas, horas, trazo y la llegada estimada de cada parada—, para las dos pantallas que
 * las pintan: el Gestor de Rutas y «Ruta de hoy» (D-467).
 *
 * Todo esto vivía dentro de `routes/page.tsx` (D-437, D-443, D-456, D-461). Se sacó tal cual, sin cambiar una regla, cuando
 * el dueño pidió el mapa del Gestor en la pestaña «Mapa» para todos: dos pantallas con dos copias de la medida acabarían
 * dando millas distintas para la misma ruta. Lo que NO cambió:
 *   · mide la ruta TAL COMO ESTÁ, en el orden de la lista (`optimize: false`); no reordena ni escribe nada;
 *   · UNA llamada a `/api/optimize-route` por ruta con paradas y por FORMA de la ruta; una a la vez;
 *   · volver a una forma ya medida la repinta sin llamar; una medida que falló no se reintenta sola (`reintentaLaMedida`).
 */

/** The day's routes are timed from this clock, with a reload buffer at each pickup stop (RELOAD_MIN). */
/** La clave de la hora estimada de una recogida en `etas`: «P:» + sus órdenes, igual en la medida y en la tabla (D-616). */
export const claveDeRecogida = (ordenes: readonly string[]): string => `P:${ordenes.join(",")}`;

/**
 * Las órdenes con las que se GUARDÓ la hora de una recogida: las de su PARADA del día entera (D-680). La medida va por
 * paradas (`listaDelDia`: tres recogidas seguidas en la misma tienda son UNA visita, «P:a,b,c»), y la tabla pinta una fila
 * por orden (D-444): buscando con las de la fila («P:a») solo acertaba la recogida que iba sola en su tienda; las demás
 * decían «sin base» (el dueño, 2026-10-25: «whats no base?»). `numero` es el de la parada del día de esa fila
 * (`dia.deFila[k]`); si no es una recogida que contenga a la fila, las de la fila, como hasta aquí.
 */
export function ordenesDeLaRecogidaMedida(
  paradas: readonly { tipo: "P" | "D"; ordenes: readonly string[] }[], numero: number | undefined, deLaFila: readonly string[],
): readonly string[] {
  const p = numero != null ? paradas[numero - 1] : undefined;
  return p && p.tipo === "P" && deLaFila.every((id) => p.ordenes.includes(id)) ? p.ordenes : deLaFila;
}

export const DAY_START_MIN = 8 * 60 + 30; // 08:30 (el dueño, 2026-12-01: «por default es 8:30»)

export function fmtMinutes(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h} h ${rem} min` : `${h} h`;
}

export function fmtClock(min: number): string {
  const total = Math.round(min);
  const h = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** A route's traced path, split so the run and the empty drive back to the
 * base can be styled differently (solid vs dashed). Since D-443 a route is
 * ONE list, so there is one trace per driver. */
export interface TripTrace {
  delivery: [number, number][];
  ret: [number, number][];
}

/** What the route actually costs. Wheel time alone understates the day:
 * six stops spend over an hour standing still being unloaded, and that time
 * is already programmed per order (delivery_duration). */
export interface TripStat {
  miles: number;
  /** Time behind the wheel, pickup out and back. */
  driveMin: number;
  /** Time parked, unloading — the sum of this load's stop durations. */
  serviceMin: number;
  /** driveMin + serviceMin: the truck is busy this long. */
  totalMin: number;
  stops: number;
  /** Leaves the pickup / back at the pickup, "HH:MM". Vacía si no se pudo calcular (D-906): la fila de la base no pone hora. */
  start: string;
  end: string;
}

/** Lo medido de la ruta de un chofer TAL COMO ESTÁ (D-437): no reordena ni se guarda, solo se pinta. */
export interface MedidaDeLaRuta {
  miles: number;
  seconds: number;
  traces: TripTrace[];
  /** The whole list (D-443: one per driver), or `null` if it couldn't be measured. */
  stat: TripStat | null;
  /** Whole day: driving + unloading + reloading at each pickup stop. */
  dayMinutes: number;
  /** Estimated arrival time per stop id, "HH:MM". */
  etas: Record<string, string>;
  /** Las paradas pendientes a las que no se les puede dar hora, y por qué (D-906): falta un tramo, o es una recogida a
   *  medias de la que el camión ya se fue. La celda lo dice, no inventa. */
  sinHora?: Record<string, MotivoSinHora>;
  /** Lo que hace falta para rehacer las horas sin volver a llamar al router cuando se hace una parada (D-691). Desde
   *  D-906, con las coordenadas de cada punto, de la base y del fin: el reloj comprueba los tramos con ellas. */
  reloj?: { puntos: PuntoDelReloj[]; legs: number[]; conBase: boolean; vuelve: boolean; fecha: string; driveMin: number; base?: CoordenadasDelReloj | null; fin?: CoordenadasDelReloj | null };
}

/** Lo que cambia las horas sin cambiar la medida (D-906): la hora de salida prevista del chofer (su turno, de Ajustes →
 *  Rutas) y la última posición de su camión (TrackSolid). */
export interface ExtrasDelReloj { salidaPrevistaMin?: number; camion?: CamionDelReloj | null }

/** Lo que el panel «Choferes y rutas» y la tarjeta pintan de una ruta medida. */
export interface InfoDeRuta { miles: number; duration_text: string; minutes: number; dayMinutes: number; dayText: string }

/** Lo que hace falta de una orden para medir su ruta. `Delivery` lo cumple, y la parada mínima de «Ruta de hoy» también. */
export interface OrdenMedida extends OrdenDelReloj {
  id: string;
  route_seq?: number | null;
  load_no?: number | null;
  pickup_seq?: number | string | null;
  delivery_lat?: number | null;
  delivery_lng?: number | null;
  delivery_date?: string | null;
  delivery_duration?: string | null;
  pickup_duration?: string | null;
  actual_pallets?: number | null;
  est_pallets?: number | null;
  /** 367: el regreso a tienda (la R pegada a su entrega). */
  has_return?: boolean | null;
  return_store?: string | null;
  return_dropped_at?: string | null;
  store?: string | null;
  pickup_name?: string | null;
}

type Coords = { lat: number; lng: number };
export type ProveedorDeRuta = { provider: string; traffic: boolean };

/**
 * Mide UNA lista: la base (si hay), cada recogida en su tienda (con la recarga, `RELOAD_MIN`), cada entrega, y vuelta a la
 * base. Una recogida en una tienda sin coordenadas en Ajustes, o una entrega sin pin, no se miden (no se inventa un punto).
 * `pide` es `fetch`; se pasa para poder probarla sin red.
 */
export async function mideLaLista<T extends OrdenMedida>(e: {
  lista: readonly ParadaDeLaLista[]; ordenes: readonly T[]; base: [number, number] | null;
  /** Dónde termina (166): sin él, vuelve a la base; `null`, no vuelve; otro punto, acaba allí (`cuerpoDeLaMedida`). */
  fin?: [number, number] | null;
  coordsDeTienda: (nombre: string | null) => Coords | null; fecha: string;
  pide: (url: string, init: RequestInit) => Promise<{ ok: boolean; status?: number; headers?: { get: (n: string) => string | null }; json: () => Promise<unknown> }>;
  /** El instante en que se mide (para las pruebas) y lo que mueve las horas sin medir (`ExtrasDelReloj`). */
  ahora?: Date; extras?: ExtrasDelReloj;
  /** La hora de salida elegida para ese chofer ese día (360), solo para el tráfico de Google. Sin ella, las 08:00. */
  salidaMin?: number | null;
  /** Escala de la espera tras un 429 (pruebas: 0). */
  esperaMs?: number;
}): Promise<{ medida: MedidaDeLaRuta; proveedor: ProveedorDeRuta | null }> {
  const { base: depot } = e;
  // D-906: el camino se pide en el orden en que la ruta se está HACIENDO (lo hecho por su hora real, luego lo pendiente
  // en el orden de la lista), no en el de la lista: así el tramo «última hecha → primera pendiente» lo da el router. Con la
  // lista cumplida en orden es la misma lista.
  const lista = enOrdenDeEjecucion(e.lista, e.ordenes, e.fecha);
  const byId = new Map(e.ordenes.map((d) => [d.id, d]));
  // Lo que el camión pasa parado en cada parada, contado como el optimizador y el motor (D-461): las recogidas seguidas en
  // la misma tienda son UNA visita. Hasta aquí cada fila P sumaba la recarga entera.
  // Modelo GPS (`lib/tiempos-de-servicio`): la descarga por pallets; la carga, lo fijo de la tienda una vez por visita más cada orden.
  const parado = minutosEnCadaParada(lista, lista.map((p) => (p.tipo === "D" ? descargaDeLaOrdenMin(byId.get(p.orden), serviceMin) : p.ordenes.reduce((n, id) => n + cargaDeLaOrdenMin(byId.get(id)), 0))), RELOAD_MIN,
    lista.map((p) => (p.tipo === "P" ? cargaFijaDeTienda(p.tienda) : null)));
  // Los puntos en el orden de la lista. El id de una recogida es «P:» + sus órdenes (D-616, 2026-10-20): hasta aquí era «P:» +
  // su PUESTO en la lista medida, y la tabla lo buscaba con el puesto en la lista de PENDIENTES; con paradas ya hechas delante
  // (D-529 mide el día entero) los puestos no coinciden y la recogida salía «no base» (el dueño: «WHY DOES IT SAYS NO BASE»).
  const puntos: (PuntoDelReloj & { lat: number; lng: number })[] = [];
  lista.forEach((p, i) => {
    if (p.tipo === "D") {
      const d = byId.get(p.orden);
      if (d?.delivery_lat != null && d.delivery_lng != null) puntos.push({ id: d.id, lat: d.delivery_lat, lng: d.delivery_lng, servicio: parado[i], tipo: "D", ordenes: [d.id] });
      // 367: la R justo detrás: la tienda donde se deja lo devuelto. Sin órdenes (no tiene hora real que leer): siempre pendiente.
      if (d && regresoPendiente(d)) {
        const c = e.coordsDeTienda(tiendaDelRegreso(d));
        if (c) puntos.push({ id: claveDelRegreso(d.id), lat: c.lat, lng: c.lng, servicio: MINUTOS_DE_LA_PARADA_R, tipo: "D", ordenes: [] });
      }
    } else {
      const c = e.coordsDeTienda(p.tienda);
      if (c) puntos.push({ id: claveDeRecogida(p.ordenes), lat: c.lat, lng: c.lng, servicio: parado[i], tipo: "P", ordenes: p.ordenes });
    }
  });
  const vacia: MedidaDeLaRuta = { miles: 0, seconds: 0, traces: [], stat: null, dayMinutes: 0, etas: {} };
  // Sin nada que medir (sin pins, o un solo punto sin base de la que salir): se queda sin números.
  if (!puntos.length || (puntos.length < 2 && !depot)) return { medida: vacia, proveedor: null };
  const pideUnaVez = () => e.pide("/api/optimize-route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // The run's own date drives PREDICTIVE traffic: a route planned tonight
    // for tomorrow gets tomorrow-morning conditions, not tonight's empty roads.
    body: JSON.stringify(cuerpoDeLaMedida(puntos.map(({ id, lat, lng }) => ({ id, lat, lng })), depot, e.ordenes[0]?.delivery_date ?? e.fecha, e.fin, e.salidaMin)),
  });
  // D-1216: «demasiadas peticiones» (429) no es un fallo de la ruta: se espera lo que dice el servidor y se pide otra vez
  // (dos veces como mucho). Hasta aquí esa ruta se quedaba «sin medida» hasta que alguien pulsara ↻.
  let res = await pideUnaVez();
  for (let intento = 0; res.status === 429 && intento < 2; intento++) {
    const seg = Math.min(60, Math.max(1, Number(res.headers?.get("Retry-After")) || 5));
    await new Promise((ok) => setTimeout(ok, seg * 1000 * (e.esperaMs ?? 1)));
    res = await pideUnaVez();
  }
  const data = (await res.json()) as { error?: string; provider?: string; traffic?: boolean; legs?: number[]; geometry?: [number, number][]; miles: number; duration_seconds: number };
  if (!res.ok) throw new Error(data.error || "Route measurement failed");
  const proveedor: ProveedorDeRuta | null = data.provider ? { provider: data.provider, traffic: !!data.traffic } : null;
  const legs = (data.legs ?? []) as number[];

  // Split the loop geometry into the run and the empty drive back to the base. The return leg starts at the last stop,
  // so find where the path is closest to it (searching from the end) and cut there.
  const geom = ((data.geometry ?? []) as [number, number][]).map(([lng, lat]) => [lat, lng] as [number, number]);
  // Sin vuelta (`fin: null`, 166) no hay tramo vacío que separar.
  const vuelve = !!depot && e.fin !== null;
  const ultimo = vuelve ? puntos[puntos.length - 1] : undefined;
  let traces: TripTrace[];
  if (ultimo && geom.length > 2) {
    let cut = geom.length - 1, best = Infinity;
    for (let k = geom.length - 1; k >= 1; k--) {
      const dLat = geom[k][0] - ultimo.lat, dLng = geom[k][1] - ultimo.lng;
      const d2 = dLat * dLat + dLng * dLng;
      if (d2 < best) { best = d2; cut = k; }
    }
    traces = [{ delivery: geom.slice(0, cut + 1), ret: geom.slice(cut) }];
  } else {
    traces = [{ delivery: geom, ret: [] }];
  }

  // Las horas: `horasDeLaMedida` (D-602, D-691 y D-906: el reloj sale de donde está el camión, el último hecho real).
  const aPunto = (c: readonly [number, number] | null | undefined): CoordenadasDelReloj | null => (c ? { lat: c[0], lng: c[1] } : null);
  const reloj = {
    puntos: puntos.map(({ id, servicio, tipo, ordenes, lat, lng }) => ({ id, servicio, tipo, ordenes, lat, lng })), legs, conBase: !!depot, vuelve, fecha: e.fecha, driveMin: data.duration_seconds / 60,
    base: aPunto(depot), fin: aPunto(e.fin === undefined ? depot : e.fin),
  };
  const { etas, stat, sinHora } = horasDeLaMedida(reloj, e.ordenes, e.ahora, e.extras);
  return { medida: { miles: Math.round(data.miles * 10) / 10, seconds: data.duration_seconds, traces, stat: { ...stat, miles: Math.round(data.miles * 10) / 10 }, dayMinutes: stat.totalMin, etas, sinHora, reloj }, proveedor };
}

/** Las llegadas y la tarjeta de una ruta medida, con las paradas hechas TAL COMO ESTÁN ahora: se rehacen sin llamar a nadie
 *  cuando el chofer hace una parada (la forma de la ruta no cambia, D-584). */
export function horasDeLaMedida(r: NonNullable<MedidaDeLaRuta["reloj"]>, ordenes: readonly OrdenDelReloj[], ahora?: Date, extras?: ExtrasDelReloj): { etas: Record<string, string>; stat: TripStat; sinHora: Record<string, MotivoSinHora> } {
  const { etas, salida, clock, servicio, sinHora } = relojDeLaRuta({ ...r, ordenes, ahora, ...extras });
  const stat: TripStat = {
    miles: 0, driveMin: r.driveMin, serviceMin: servicio, totalMin: r.driveMin + servicio,
    // Una hora que no se pudo calcular va vacía: la fila de la base no la pinta (D-906).
    stops: r.puntos.length, start: salida == null ? "" : fmtReloj(salida), end: clock == null ? "" : fmtReloj(clock),
  };
  return { etas, stat, sinHora };
}

/** La forma de la ruta que se mide (D-456): la de `firmaDeLaMedida` —fecha, paradas, puestos, pines— MÁS la lista tal como
 *  se pinta. La misma ruta guardada da otra lista si cambia la capacidad del camión (sin posición guardada, las recogidas se
 *  cortan por lo que cabe) o si llega el plan publicado, y la llegada de cada recogida va por su puesto EN la lista: una
 *  medida guardada de la lista de antes pondría las horas en la fila que no es. */
export function firmaDeLaForma(fecha: string, clave: string, stops: readonly OrdenMedida[], listaDeLaRuta: readonly ParadaDeLaLista[], extremos = ""): string {
  // `extremos` (166): de dónde sale y dónde termina. Cambiar la salida o el fin de ese día es otra forma, y se vuelve a medir.
  // D-906: la forma es la del orden en que se está HACIENDO (`enOrdenDeEjecucion`, el que se le pide al router). Hacer una
  // parada en el orden de la lista no la cambia (D-584); hacerla fuera de orden sí, y esa ruta se vuelve a medir.
  const lista = enOrdenDeEjecucion(listaDeLaRuta, stops, fecha);
  const porId = new Map(stops.map((s) => [s.id, s]));
  // 367: activar o quitar un regreso, o cambiar su tienda, es otra forma (la R entra o sale del camino).
  const r = (id: string) => { const o = porId.get(id); return o && regresoPendiente(o) ? `R${tiendaDelRegreso(o) ?? ""}` : ""; };
  return `${firmaDeLaMedida(fecha, clave, stops)}|${lista.map((p) => (p.tipo === "P" ? `P${p.ordenes.join("+")}` : `D${p.orden}${r(p.orden)}`)).join(",")}${extremos ? `|${extremos}` : ""}`;
}

export interface EntradaDeLaMedida<T extends OrdenMedida> {
  /** El día que se mira. Cambiarlo tira todo lo pintado. */
  date: string;
  /** Las paradas PENDIENTES de cada ruta, en su orden. */
  porChofer: ReadonlyMap<string, T[]>;
  /** Las rutas que hay que tener medidas, en orden de prioridad. */
  rutasAMedir: readonly string[];
  /** ¿Esta ruta se mide ahora? (para decir «calculando…» o «—»). */
  seMide: (clave: string) => boolean;
  /** La lista de la ruta tal como se pinta (`lecturaDe(clave, stops).paradas`). */
  listaDe: (clave: string, stops: T[]) => readonly ParadaDeLaLista[];
  /** La tienda de la que sale el chofer ese día (D-461; desde la 166, la elegida para ese día si la hay), o `null`. */
  tiendaBaseDe: (clave: string) => NamedLocation | null;
  /** La tienda donde TERMINA ese día (166, `base-del-dia.ts`); `null` = no vuelve. Sin esto, vuelve a la base. */
  tiendaFinDe?: (clave: string) => NamedLocation | null;
  /** Las coordenadas de una tienda de recogida, de Ajustes (sin llamar a nadie). */
  coordsDeTienda: (nombre: string | null) => Coords | null;
  /** Las rutas cuya base se busca de antemano, para pintar su «P» antes de medir. */
  conParadas: readonly string[];
  /** Lo que, al cambiar, puede cambiar la lista sin que cambien las órdenes: el plan publicado, la capacidad, las tiendas. */
  invalida: readonly [unknown, unknown, unknown, unknown];
  /** Buscar la dirección de la base de cada ruta (`/api/geocode-point`): «siempre» (el Gestor, como hasta ahora) o solo si
   *  la tienda base no tiene coordenadas en Ajustes. */
  buscaBases?: "siempre" | "si_falta";
  /** A qué hora sale ese chofer si aún no ha hecho nada (su turno, en minutos). Sin esto, las 08:00 (D-906). */
  salidaPrevistaDe?: (clave: string) => number | undefined;
  /** La hora de salida ELEGIDA para ese chofer ese día (360), si la hay: el tráfico se pide a esa hora y cambiarla vuelve a medir. */
  salidaDelDiaDe?: (clave: string) => number | undefined;
  /** La última posición del camión de ese chofer (TrackSolid), si la hay (D-906). Solo acorta el primer tramo. */
  camionDe?: (clave: string) => CamionDelReloj | null;
}

/** La medida con sus horas rehechas para las órdenes de ahora (lo hecho ancla el reloj). Sin `reloj`, tal cual. */
export function conHorasDeAhora(m: MedidaDeLaRuta, ordenes: readonly OrdenDelReloj[], ahora?: Date, extras?: ExtrasDelReloj): MedidaDeLaRuta {
  if (!m.reloj || !m.stat) return m;
  const { etas, stat, sinHora } = horasDeLaMedida(m.reloj, ordenes, ahora, extras);
  return { ...m, etas, sinHora, stat: { ...stat, miles: m.stat.miles }, dayMinutes: stat.totalMin };
}

/** Cada cuánto se rehacen las horas de HOY sin volver a medir (D-906): el reloj corre, y «ahora» no es el de cuando se
 *  midió la ruta. Sin llamadas: es la misma medida con otra hora. */
export const REFRESCO_DE_LAS_HORAS_MS = 60_000;

export function useMedidaDeRutas<T extends OrdenMedida>(e: EntradaDeLaMedida<T>) {
  const { date, porChofer: byDriver, tiendaBaseDe } = e;
  // La ruta que se está midiendo ahora (una a la vez, D-437).
  const [midiendo, setMidiendo] = useState<string | null>(null);
  const [routeInfo, setRouteInfo] = useState<Record<string, InfoDeRuta>>({});
  // What the whole list costs, per driver (D-443: one per driver; until then, one per truckload).
  const [routeStats, setRouteStats] = useState<Record<string, TripStat | null>>({});
  const [routeLines, setRouteLines] = useState<Record<string, TripTrace[]>>({});
  const [routeEtas, setRouteEtas] = useState<Record<string, Record<string, string>>>({});
  // Las paradas de cada ruta que se quedaron sin hora, y por qué (D-906).
  const [routeSinHora, setRouteSinHora] = useState<Record<string, Record<string, MotivoSinHora>>>({});
  const [depotCoords, setDepotCoords] = useState<Record<string, [number, number]>>({});
  // Which router actually answered last — so the page can say whether the
  // mileage/ETAs account for traffic (Google) or are free-flow (OSRM fallback).
  const lastProviderRef = useRef<ProveedorDeRuta | null>(null);
  const [routerInfo, setRouterInfo] = useState<ProveedorDeRuta | null>(null);

  // A newly-viewed date invalidates any measured summary/trace from before.
  useEffect(() => { setRouteInfo({}); setRouteStats({}); setRouteLines({}); setRouteEtas({}); setRouteSinHora({}); }, [date]);

  const pickupAddressFor = (laneKey: string): string | null => (tiendaBaseDe(laneKey)?.address ?? "").trim() || null;

  // Geocode (and cache, keyed by the address string) a pickup/depot address.
  // «Ruta de hoy» pregunta por cada dirección UNA vez por visita, conteste o no: cuatro rutas que salen de la misma tienda
  // son una llamada, y una dirección que no se encuentra no se vuelve a pedir cada vez que se relee el día.
  const basesPedidas = useRef(new Map<string, Promise<[number, number] | null>>());
  const getDepotCoords = (address: string | null): Promise<[number, number] | null> => {
    const key = (address ?? "").trim();
    if (e.buscaBases !== "si_falta") return buscaLaBase(key);
    const ya = basesPedidas.current.get(key);
    if (ya) return ya;
    const pedida = buscaLaBase(key);
    basesPedidas.current.set(key, pedida);
    return pedida;
  };
  const buscaLaBase = async (key: string): Promise<[number, number] | null> => {
    if (!key) return null;
    if (depotCoords[key]) return depotCoords[key];
    try {
      const res = await fetch("/api/geocode-point", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: key }),
      });
      if (!res.ok) return null;
      const point = await res.json();
      const coords: [number, number] = [point.lat, point.lng];
      setDepotCoords((p) => ({ ...p, [key]: coords }));
      return coords;
    } catch {
      return null;
    }
  };

  // La base (la tienda del chofer, `tiendaBaseDe`): sus coordenadas de Ajustes si las tiene; si no, las que la pantalla ya
  // buscó para pintar la «P».
  const baseDeLaRuta = (laneKey: string): { lat: number; lng: number } | null => {
    const tienda = tiendaBaseDe(laneKey);
    if (!tienda) return null;
    if (tienda.lat != null && tienda.lng != null) return { lat: tienda.lat, lng: tienda.lng };
    const c = depotCoords[(tienda.address || "").trim()];
    return c ? { lat: c[0], lng: c[1] } : null;
  };
  // Dónde TERMINA (166): la tienda de `tiendaFinDe`, por las mismas coordenadas; sin `tiendaFinDe`, la base. `null`: no vuelve
  // (o su punto aún no se buscó). Sin salida no hay fin.
  const tiendaDelFin = (laneKey: string): NamedLocation | null => (!tiendaBaseDe(laneKey) ? null : e.tiendaFinDe ? e.tiendaFinDe(laneKey) : tiendaBaseDe(laneKey));
  const finDeLaRuta = (laneKey: string): { lat: number; lng: number } | null => {
    const tienda = tiendaDelFin(laneKey);
    if (!tienda) return null;
    if (tienda.lat != null && tienda.lng != null) return { lat: tienda.lat, lng: tienda.lng };
    const c = depotCoords[(tienda.address || "").trim()];
    return c ? { lat: c[0], lng: c[1] } : null;
  };
  /** De dónde sale y dónde termina, en texto: entra en la forma de la ruta (`firmaDeLaForma`). */
  const extremosDe = (laneKey: string): string => { const s = e.salidaDelDiaDe?.(laneKey); return `${tiendaBaseDe(laneKey)?.name ?? ""}>${tiendaDelFin(laneKey)?.name ?? "·"}${s != null ? `@${s}` : ""}`; };

  // A driver's stops changed, so any earlier measured summary/trace is stale —
  // drop it rather than show a route that no longer matches. (It's measured again, in the NEW order.)
  const clearRouteFor = (driver: string) => {
    setRouteInfo((p) => { const { [driver]: _drop, ...rest } = p; return rest; });
    setRouteStats((p) => { const { [driver]: _drop, ...rest } = p; return rest; });
    setRouteLines((p) => { const { [driver]: _drop, ...rest } = p; return rest; });
    setRouteEtas((p) => { const { [driver]: _drop, ...rest } = p; return rest; });
    setRouteSinHora((p) => { const { [driver]: _drop, ...rest } = p; return rest; });
  };
  const extrasDe = (clave: string): ExtrasDelReloj => ({ salidaPrevistaMin: e.salidaPrevistaDe?.(clave), camion: e.camionDe?.(clave) ?? null });

  /** Mide la ruta de un chofer TAL COMO ESTÁ —su lista, la que pinta la tabla—. NO reordena ni escribe nada (D-437). */
  const mideLaRuta = async (laneKey: string, stopList: T[]): Promise<MedidaDeLaRuta> => {
    // La base del chofer (D-461): sus coordenadas de Ajustes; sin ellas, las de su dirección.
    const base = baseDeLaRuta(laneKey);
    const depot: [number, number] | null = base ? [base.lat, base.lng] : await getDepotCoords(pickupAddressFor(laneKey));
    // Y dónde termina (166): la vuelta va a ESA tienda; sin tienda de fin, no vuelve.
    const tiendaFin = tiendaDelFin(laneKey), finC = finDeLaRuta(laneKey);
    const fin: [number, number] | null = !tiendaFin ? null : finC ? [finC.lat, finC.lng] : await getDepotCoords((tiendaFin.address ?? "").trim() || null);
    const r = await mideLaLista({ lista: e.listaDe(laneKey, stopList), ordenes: stopList, base: depot, fin: depot ? fin : undefined, coordsDeTienda: e.coordsDeTienda, fecha: date, extras: extrasDe(laneKey), salidaMin: e.salidaDelDiaDe?.(laneKey) ?? null, pide: (url, init) => fetch(url, init) });
    if (r.proveedor) lastProviderRef.current = r.proveedor;
    return r.medida;
  };

  /** Pinta lo medido en la tarjeta y el mapa. Solo pinta: la ruta no se toca. */
  const pintaLaMedida = (driver: string, m0: MedidaDeLaRuta) => {
    medidaPintada.current[driver] = m0;
    const m = conHorasDeAhora(m0, formaActual.current.byDriver.get(driver) ?? [], undefined, extrasDe(driver));
    setRouteInfo((p) => ({ ...p, [driver]: { miles: m.miles, duration_text: fmtMinutes(m.seconds / 60), minutes: m.seconds / 60, dayMinutes: m.dayMinutes, dayText: fmtMinutes(m.dayMinutes) } }));
    setRouteStats((p) => ({ ...p, [driver]: m.stat }));
    setRouteLines((p) => ({ ...p, [driver]: m.traces }));
    setRouteEtas((p) => ({ ...p, [driver]: m.etas }));
    setRouteSinHora((p) => ({ ...p, [driver]: m.sinHora ?? {} }));
  };

  // D-691: hacer una parada no cambia la forma (no se vuelve a medir), pero sí las horas de lo que queda: se rehacen de la
  // medida pintada con las órdenes de ahora, sin llamar al router.
  // D-906: y el reloj corre. Las horas de HOY se rehacen también cada minuto (`REFRESCO_DE_LAS_HORAS_MS`) y cuando llega
  // otra posición del camión: hasta aquí «ahora» era el de la última vez que cambió una orden, y una pantalla abierta desde
  // las 08:10 seguía enseñando a las 09:25 las llegadas calculadas a las 08:10.
  const medidaPintada = useRef<Record<string, MedidaDeLaRuta>>({});
  const [minuto, setMinuto] = useState(0);
  const esHoy = date === ahoraDelNegocio().fecha;
  useEffect(() => {
    if (!esHoy) return;
    const reloj = setInterval(() => { if (typeof document === "undefined" || document.visibilityState === "visible") setMinuto((n) => n + 1); }, REFRESCO_DE_LAS_HORAS_MS);
    return () => clearInterval(reloj);
  }, [esHoy]);
  const camionesAhora = e.camionDe ? e.rutasAMedir.map((k) => { const c = e.camionDe!(k); return c ? `${k}=${c.lat.toFixed(4)},${c.lng.toFixed(4)}@${String(c.en)}` : ""; }).join("\u0001") : "";
  const salidasAhora = e.salidaPrevistaDe ? e.rutasAMedir.map((k) => `${k}=${e.salidaPrevistaDe!(k) ?? ""}`).join("\u0001") : "";
  useEffect(() => {
    for (const [k, m0] of Object.entries(medidaPintada.current)) {
      if (!routeInfo[k] || !m0.reloj) continue;
      const m = conHorasDeAhora(m0, byDriver.get(k) ?? [], undefined, extrasDe(k));
      setRouteEtas((p) => (JSON.stringify(p[k]) === JSON.stringify(m.etas) ? p : { ...p, [k]: m.etas }));
      setRouteStats((p) => (JSON.stringify(p[k]) === JSON.stringify(m.stat) ? p : { ...p, [k]: m.stat }));
      setRouteSinHora((p) => (JSON.stringify(p[k] ?? {}) === JSON.stringify(m.sinHora ?? {}) ? p : { ...p, [k]: m.sinHora ?? {} }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byDriver, minuto, camionesAhora, salidasAhora]);
  // Lo último que se pinta, para no pintar una medida que llega tarde: si la ruta cambió mientras se medía (una flecha
  // a mitad), esa medida es de la forma de antes y se tira; la nueva forma se mide aparte.
  const formaActual = useRef({ date, byDriver });
  formaActual.current = { date, byDriver };
  const firmaDe = (clave: string, stops: T[]): string => firmaDeLaForma(date, clave, stops, e.listaDe(clave, stops), extremosDe(clave));
  // Cambiar de dónde sale o dónde termina una ruta (166) no cambia sus paradas: sin esto, nada la volvería a medir.
  const extremosAhora = [...new Set([...e.rutasAMedir, ...e.conParadas])].map((k) => `${k}=${extremosDe(k)}`).join("\u0001");
  const firmaAhora = useRef(firmaDe);
  firmaAhora.current = firmaDe;
  // De qué forma de la ruta es cada medida pintada. Si la ruta cambia por donde sea —también cuando se le QUITAN paradas
  // desde otra ruta (el tablero y «Asignar» solo limpiaban la de destino)—, lo pintado se tira: así una ruta que se quedó
  // vacía no conserva sus millas ni su línea (Julio, D-437).
  const firmaPintada = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const k of Object.keys(routeInfo)) {
      if (firmaPintada.current[k] !== firmaDe(k, byDriver.get(k) ?? [])) clearRouteFor(k);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byDriver, routeInfo, date, e.invalida[0], e.invalida[1], e.invalida[2], extremosAhora]);
  // Las medidas de esta visita, por forma de la ruta (D-456): volver a una forma ya medida —deshacer, subir y bajar la misma
  // parada— la repinta de aquí, sin llamar a nadie. Una forma cuya medida falló queda como `MEDIDA_FALLIDA` y no se vuelve a
  // pedir sola: la tarjeta lo dice y ofrece «↻» (`reintentaLaMedida`, una llamada por pulsación).
  const medidas = useRef(new Map<string, MedidaDeLaRuta | typeof MEDIDA_FALLIDA>());
  const [reintentos, setReintentos] = useState(0);
  const mide = async (driver: string, stops: T[]) => {
    setMidiendo(driver);
    const firma = firmaDe(driver, stops);
    try {
      const m = await mideLaRuta(driver, stops);
      medidas.current.set(firma, m);
      if (firmaAhora.current(driver, formaActual.current.byDriver.get(driver) ?? []) === firma) { firmaPintada.current[driver] = firma; pintaLaMedida(driver, m); }
    } catch {
      // Sin medida (sin sesión, sin red, el proveedor caído): la tarjeta se queda sin millas y la columna «Llegada» dice
      // «sin medida». No se reintenta en bucle: esa forma queda apuntada como fallida hasta que alguien pulse «↻».
      medidas.current.set(firma, MEDIDA_FALLIDA);
    } finally {
      setMidiendo(null);
      setRouterInfo(lastProviderRef.current);
    }
  };

  /** «↻» de una ruta cuya medida falló: olvida el fallo de ESA forma y la pide otra vez. Una llamada por pulsación. */
  const reintentaLaMedida = (clave: string) => {
    medidas.current.delete(firmaDe(clave, byDriver.get(clave) ?? []));
    setReintentos((n) => n + 1);
  };

  // Resolve every driver's pickup point up front, so the map can show each
  // as its loop's start/end pin even before a route's been measured.
  useEffect(() => {
    for (const clave of e.conParadas) {
      // «Ruta de hoy» no busca la dirección de una base que ya tiene su punto en Ajustes: una llamada menos por base.
      // Y la del fin (166), si es otra tienda y no tiene punto todavía: para pintar su marca antes de medir.
      const fin = tiendaDelFin(clave);
      if (fin && fin.name !== tiendaBaseDe(clave)?.name && !finDeLaRuta(clave)) getDepotCoords((fin.address ?? "").trim() || null);
      if (e.buscaBases === "si_falta" && baseDeLaRuta(clave)) continue;
      getDepotCoords(pickupAddressFor(clave));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byDriver, e.invalida[3], extremosAhora]);

  // Una a la vez, en el orden de `rutasAMedir`. Cada FORMA de la ruta se pide una sola vez (`firmaDe`); lo ya medido se
  // repinta de `medidas` sin llamar; lo que falló no se reintenta solo (`siguienteMedida`).
  //   · Llamadas: al cargar un día, UNA por ruta con paradas; por cada cambio, UNA por ruta cuya forma cambió (dos si una
  //     orden pasa de un chofer a otro), y NINGUNA si se vuelve a una forma ya medida.
  const queMedir = e.rutasAMedir.join("\u0001");
  useEffect(() => {
    const rutas = e.rutasAMedir.map((clave) => ({ clave, firma: firmaDe(clave, byDriver.get(clave) ?? []) }));
    const pintadas = Object.fromEntries(Object.keys(routeInfo).map((k) => [k, firmaPintada.current[k]]));
    const que = siguienteMedida<MedidaDeLaRuta>(rutas, pintadas, medidas.current);
    for (const r of que.repinta) { firmaPintada.current[r.clave] = r.firma; pintaLaMedida(r.clave, r.medida); }
    if (midiendo == null && que.pide) void mide(que.pide.clave, byDriver.get(que.pide.clave) ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queMedir, routeInfo, midiendo, byDriver, date, reintentos, e.invalida[0], e.invalida[1], e.invalida[2], extremosAhora]);

  /** En qué está la medida de una ruta, para que la columna «Llegada» diga algo en vez de «—». */
  const estadoDeLaMedida = (clave: string, stops: T[]): EstadoDeLaMedida => {
    const firma = firmaDe(clave, stops);
    if (routeInfo[clave] && firmaPintada.current[clave] === firma) return "medida";
    if (medidas.current.get(firma) === MEDIDA_FALLIDA) return "fallo";
    return e.seMide(clave) ? "calculando" : "sin_pedir";
  };

  return { midiendo, routeInfo, routeStats, routeLines, routeEtas, routeSinHora, depotCoords, routerInfo, getDepotCoords, baseDeLaRuta, finDeLaRuta, pickupAddressFor, clearRouteFor, reintentaLaMedida, estadoDeLaMedida };
}

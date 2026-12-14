// ============================================================
// Warehouse · Llegadas: las horas ESTIMADAS de cada parada cuando el Gestor no dejó apuntada una medida
// (`delivery_eta_plans`). Ayuda 0256f2d1 (Carlos Fuentes, 2026-12-10): «todo esto debe ir sync con las rutas y cambios que
// el routes manager este haciendo». Y el dueño, el mismo día: «porque sale asi a carlos fuente si ya la publique».
//
// Por qué hace falta: el Gestor solo apunta sus llegadas medidas para HOY (`apuntaEtas`, routes/page.tsx), y logística
// casi nunca pulsa «Publicar» (`route_plans`): arma la ruta asignando y ordenando, y eso vive en `deliveries`
// (assigned_driver, route_seq, pickup_seq). Para MAÑANA no había ninguna hora y Llegadas decía «sin ruta publicada».
//
// Aquí: la lista de cada chofer en el MISMO orden que la lee el Gestor (`listaDelChofer`) y un reloj en línea recta, el
// mismo de su «📅 Horario» y «📍 Mejor lugar» (`costeDeLaRuta`: millas en línea recta × rodeo, 30 mph, descarga de cada
// orden). Sin Google ni OSRM: funciona aunque Google esté caído. Puro, lo prueba el .test.ts.
// ============================================================

import { listaDelChofer, tiendaDeRecogida, type OrdenDeLaLista } from "./lista-unica";
import { descargaDeLaOrdenMin } from "@/lib/tiempos-de-servicio";
import { costeDeLaRuta, type LatLng, type ParadaDeRuta } from "./mejor-lugar";
import { serviceMin } from "./trip-timing";

export interface OrdenParaEstimar extends OrdenDeLaLista {
  assigned_driver?: string | null;
  delivery_lat?: number | null;
  delivery_lng?: number | null;
  pickup_point_lat?: number | null;
  pickup_point_lng?: number | null;
  pickup_lat?: number | null;
  pickup_lng?: number | null;
  delivery_duration?: string | null;
  pickup_duration?: string | null;
}

/** Una parada del chofer en el orden de su lista, con su hora. `clave`: «P:id» o «D:id», como en `delivery_eta_plans`. */
export interface ParadaEstimada { clave: string; id: string; tipo: "P" | "D"; puesto: number; eta: number }

const punto = (lat: unknown, lng: unknown): LatLng | null =>
  typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;

/**
 * Las paradas de UN chofer, en el orden del Gestor, con su llegada estimada (minutos desde medianoche). Sale de la tienda
 * de su primera recogida a `inicioMin`; una parada sin punto no suma camino, solo su descarga.
 */
export function paradasEstimadasDelChofer(
  ordenes: readonly OrdenParaEstimar[],
  e: { capacidad: number; inicioMin: number; coordsDeTienda: (nombre: string | null) => LatLng | null; recogidasHechas?: ReadonlySet<string> },
): ParadaEstimada[] {
  const byId = new Map(ordenes.map((o) => [o.id, o]));
  const lista = listaDelChofer(ordenes, e.capacidad, e.recogidasHechas);
  const filas: { clave: string; id: string; tipo: "P" | "D"; p: ParadaDeRuta }[] = [];
  for (const s of lista) {
    if (s.tipo === "D") {
      const o = byId.get(s.orden);
      if (!o) continue;
      const pt = punto(o.delivery_lat, o.delivery_lng);
      filas.push({ clave: `D:${o.id}`, id: o.id, tipo: "D", p: { id: `D:${o.id}`, lat: pt?.lat, lng: pt?.lng, pallets: 0, ventana: null, servicioMin: descargaDeLaOrdenMin(o, serviceMin) } });
    } else {
      for (const id of s.ordenes) {
        const o = byId.get(id);
        if (!o) continue;
        const pt = punto(o.pickup_point_lat, o.pickup_point_lng) ?? e.coordsDeTienda(s.tienda ?? tiendaDeRecogida(o)) ?? punto(o.pickup_lat, o.pickup_lng);
        filas.push({ clave: `P:${id}`, id, tipo: "P", p: { id: `P:${id}`, lat: pt?.lat, lng: pt?.lng, pallets: 0, ventana: null, servicioMin: serviceMin(o.pickup_duration) } });
      }
    }
  }
  const primero = filas.find((f) => f.p.lat != null && f.p.lng != null);
  const base = primero ? { lat: primero.p.lat as number, lng: primero.p.lng as number } : null;
  const { llegadas } = costeDeLaRuta([filas.map((f) => f.p)], base, e.inicioMin, null);
  return filas.map((f, puesto) => ({ clave: f.clave, id: f.id, tipo: f.tipo, puesto, eta: Math.round(llegadas.get(f.clave) ?? e.inicioMin) }));
}

/**
 * Las horas de las paradas de un chofer: las del Gestor (`apuntadas`, «P:id»/«D:id» → minutos) si TODAS sus paradas
 * tienen una; si falta alguna, la ruta entera estimada (mezclar dos relojes desordena las pasadas). `estimada` lo dice.
 */
export function horasDelChofer(
  paradas: readonly ParadaEstimada[],
  apuntadas: ReadonlyMap<string, number> | undefined,
): { horas: Map<string, number>; estimada: boolean } {
  if (apuntadas && paradas.length && paradas.every((p) => apuntadas.has(p.clave))) {
    return { horas: new Map(paradas.map((p) => [p.clave, apuntadas.get(p.clave) as number])), estimada: false };
  }
  return { horas: new Map(paradas.map((p) => [p.clave, p.eta])), estimada: true };
}

/** Una firma de lo que define las rutas del día (chofer, orden, recogida, etapa): cuando cambia, se vuelven a leer las horas. */
export function firmaDeLasRutas(ordenes: readonly (OrdenParaEstimar & { stage?: string | null })[]): string {
  return ordenes.map((o) => `${o.id}|${o.assigned_driver ?? ""}|${o.route_seq ?? ""}|${o.pickup_seq ?? ""}|${o.stage ?? ""}`).sort().join(";");
}

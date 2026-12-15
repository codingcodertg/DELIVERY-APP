import { describe, it, expect } from "vitest";
import { limpiaRastro, type PuntoDeRastro, type Rastro } from "./rastro";
import type { InformeDelDia, ParadaDelInforme } from "./dia";
import { armaDias, type DatosCrudos, type FilaDeEntrega } from "./arma";
import { eficienciaDelDia, recogidasSinMarcar, uneIntervalos, MINUTOS_PARA_AUTOMARCAR } from "./eficiencia";

const T0 = Date.parse("2026-12-15T14:00:00Z");
const min = (n: number) => T0 + n * 60_000;
const TIENDA = { name: "McAllen", lat: 26.2041, lng: -98.1686 };
const TIENDA2 = { name: "Edinburg", lat: 26.3017, lng: -98.1633 };
const CLIENTE = { lat: 26.25, lng: -98.2 };
const LEJOS = { lat: 26.4, lng: -98.4 };

function viaje(a: { lat: number; lng: number }, b: { lat: number; lng: number }, m0: number, m1: number, pasoS = 10): PuntoDeRastro[] {
  const n = Math.max(1, Math.round(((m1 - m0) * 60) / pasoS));
  return Array.from({ length: n + 1 }, (_, i) => ({ t: min(m0) + i * pasoS * 1000, lat: a.lat + ((b.lat - a.lat) * i) / n, lng: a.lng + ((b.lng - a.lng) * i) / n }));
}
const parado = (p: { lat: number; lng: number }, m0: number, m1: number) => viaje(p, p, m0, m1, 30);
const camion = (...t: PuntoDeRastro[][]): Rastro => ({ fuente: "camion", puntos: limpiaRastro(t.flat()) });

const parada = (x: Partial<ParadaDelInforme>): ParadaDelInforme => ({
  clave: `${x.tipo}:${x.ordenId}`, ordenId: "o1", codigo: "1", tipo: "D", lugar: "x", cliente: null, tienda: null, esTienda: false, lat: null, lng: null,
  hecha: true, puestoPlan: null, puestoReal: null, primeraEta: null, eta: null, primeraPosterior: false, etaPosterior: false, llegada: null, salida: null,
  fuente: null, motivo: null, visita: null, difPrimera: null, difPlan: null, fueraDeOrden: false, sobreLaVentana: null, toque: null, toqueDeOtraPersona: false,
  minPlaneados: 0, ...x,
});
const informe = (paradas: ParadaDelInforme[], extra: { escaso?: boolean; millasPlan?: number | null } = {}) => ({
  fecha: "2026-12-15", choferId: "c1", chofer: "Juan", paradas, visitas: [],
  rastro: { fuente: "camion", camion: "Truck 7", puntos: 0, desde: null, hasta: null, huecos: 0, escaso: extra.escaso ?? false },
  plan: { millas: extra.millasPlan ?? 12.5, minutos: 30, tramos: 2, tramosEstimados: 0, paradas: 2 },
} as unknown as InformeDelDia);

const ordenes = [
  parada({ ordenId: "o1", tipo: "P", lat: TIENDA.lat, lng: TIENDA.lng, esTienda: true }),
  parada({ ordenId: "o1", tipo: "D", lat: CLIENTE.lat, lng: CLIENTE.lng }),
  parada({ ordenId: "o2", tipo: "P", lat: TIENDA.lat, lng: TIENDA.lng, esTienda: true }),
  parada({ ordenId: "o2", tipo: "D", lat: CLIENTE.lat, lng: CLIENTE.lng, hecha: false }),
];
const pallets = new Map([["o1", 3], ["o2", 2]]);

describe("eficiencia del día", () => {
  // En tienda 0–30, va al cliente 30–50, 20 min allí, pasa por la otra tienda 1 min, vuelve a la primera 90–110.
  const r = camion(parado(TIENDA, 0, 30), viaje(TIENDA, CLIENTE, 30, 50), parado(CLIENTE, 50, 70), viaje(CLIENTE, TIENDA2, 70, 80),
    parado(TIENDA2, 80, 81), viaje(TIENDA2, TIENDA, 81, 90), parado(TIENDA, 90, 110));

  it("suma el tiempo de TODAS las tiendas, con la regla 150 m / 2 min (la pasada de 1 min no cuenta)", () => {
    const f = eficienciaDelDia({ informe: informe(ordenes), rastro: r, tiendas: [TIENDA, TIENDA2], pallets });
    expect(f.fuente).toBe("camion");
    expect(f.camion).toBe("Truck 7");
    expect(f.visitasTienda).toBe(2);
    expect(f.minTienda).toBeGreaterThanOrEqual(50);
    expect(f.minTienda).toBeLessThanOrEqual(53);
  });

  it("tiempo en ruta: de la primera salida de tienda a la vuelta", () => {
    const f = eficienciaDelDia({ informe: informe(ordenes), rastro: r, tiendas: [TIENDA, TIENDA2], pallets });
    expect(f.volvio).toBe(true);
    expect(f.minRuta).toBeGreaterThanOrEqual(58);
    expect(f.minRuta).toBeLessThanOrEqual(61);
    expect(f.millasGps).toBeGreaterThan(5);
    expect(f.millasPlan).toBe(12.5);
  });

  it("sin vuelta a tienda, el tiempo en ruta llega al final del rastro", () => {
    const sinVuelta = camion(parado(TIENDA, 0, 30), viaje(TIENDA, CLIENTE, 30, 50), parado(CLIENTE, 50, 70));
    const f = eficienciaDelDia({ informe: informe(ordenes), rastro: sinVuelta, tiendas: [TIENDA], pallets });
    expect(f.volvio).toBe(false);
    expect(f.regreso).toBe(min(70));
  });

  it("recargó a medio día y sigue en su segundo viaje: aún no ha vuelto, cuenta hasta el final del rastro", () => {
    const recarga = camion(parado(TIENDA, 0, 30), viaje(TIENDA, CLIENTE, 30, 50), parado(CLIENTE, 50, 60), viaje(CLIENTE, TIENDA, 60, 80),
      parado(TIENDA, 80, 100), viaje(TIENDA, LEJOS, 100, 140));
    const f = eficienciaDelDia({ informe: informe(ordenes), rastro: recarga, tiendas: [TIENDA], pallets });
    expect(f.volvio).toBe(false);
    expect(f.regreso).toBe(min(140));
    expect(f.visitasTienda).toBe(2);
  });

  it("minutos en entregas y pallets recogidos / entregados", () => {
    const f = eficienciaDelDia({ informe: informe(ordenes), rastro: r, tiendas: [TIENDA, TIENDA2], pallets, pickupsAuto: 1 });
    expect(f.minEntregas).toBeGreaterThanOrEqual(20);
    expect(f.minEntregas).toBeLessThanOrEqual(23);
    expect(f.entregas).toBe(2);
    expect(f.entregasConVisita).toBe(2);
    expect(f.palletsRecogidos).toBe(5);
    expect(f.palletsEntregados).toBe(3);
    expect(f.pickupsAuto).toBe(1);
  });

  it("sin GPS: fuente «sin_gps» y sin tiempos; con rastro escaso, sin millas GPS", () => {
    const sin = eficienciaDelDia({ informe: informe(ordenes), rastro: null, tiendas: [TIENDA], pallets });
    expect(sin.fuente).toBe("sin_gps");
    expect(sin.minTienda).toBeNull(); expect(sin.minRuta).toBeNull(); expect(sin.millasGps).toBeNull();
    expect(sin.millasPlan).toBe(12.5);
    const escaso = eficienciaDelDia({ informe: informe(ordenes, { escaso: true }), rastro: r, tiendas: [TIENDA], pallets });
    expect(escaso.millasGps).toBeNull();
    expect(escaso.minTienda).not.toBeNull();
  });

  it("une ratos que se pisan", () => {
    expect(uneIntervalos([{ desde: 5, hasta: 10 }, { desde: 0, hasta: 6 }, { desde: 20, hasta: 30 }])).toEqual([{ desde: 0, hasta: 10 }, { desde: 20, hasta: 30 }]);
  });
});

describe("por el camino real: filas de la base → armaDias → eficienciaDelDia", () => {
  it("da la fila del chofer con camión, pallets de la orden y millas del plan", () => {
    const fila: FilaDeEntrega = {
      id: "o1", order_code: "FW1", order_type: "Customer", store: "McAllen", account: "Casa Uno", pickup_name: "McAllen", delivery_name: "Casa Uno", assigned_driver: "Juan",
      delivery_date: "2026-12-15", stage: "delivered", route_seq: 1, delivery_windows: null, pickup_duration: "10 min", delivery_duration: "15 min",
      delivery_lat: CLIENTE.lat, delivery_lng: CLIENTE.lng, pickup_point_lat: null, pickup_point_lng: null, pickup_lat: TIENDA.lat, pickup_lng: TIENDA.lng,
      pod_lat: CLIENTE.lat, pod_lng: CLIENTE.lng, pickup_gps_at: new Date(min(25)).toISOString(), pod_delivered_at: new Date(min(65)).toISOString(), actual_pallets: 4, est_pallets: 6,
    };
    const r = camion(parado(TIENDA, 0, 30), viaje(TIENDA, CLIENTE, 30, 50), parado(CLIENTE, 50, 70), viaje(CLIENTE, TIENDA, 70, 90), parado(TIENDA, 90, 110));
    const crudos: DatosCrudos = {
      zona: "America/Chicago", entregas: [fila], choferes: [{ id: "c1", full_name: "Juan" }], tiendas: [TIENDA],
      eventos: [{ delivery_id: "o1", kind: "picked_up", created_by: "c1", created_at: new Date(min(25)).toISOString() }, { delivery_id: "o1", kind: "delivered", created_by: "c1", created_at: new Date(min(65)).toISOString() }],
      etas: [{ delivery_id: "o1", plan_date: "2026-12-15", kind: "P", eta: "08:15" }, { delivery_id: "o1", plan_date: "2026-12-15", kind: "D", eta: "09:00" }],
      telefono: [], camiones: [{ choferId: "c1", fecha: "2026-12-15", imei: "1", nombre: "Truck 7", puntos: r.puntos }], pausas: [], tramos: new Map(),
    };
    const [d] = armaDias(crudos);
    const f = eficienciaDelDia({ informe: d.informe, rastro: d.rastro, tiendas: crudos.tiendas, pallets: new Map([["o1", 4]]) });
    expect(f).toMatchObject({ chofer: "Juan", choferId: "c1", fuente: "camion", camion: "Truck 7", volvio: true, palletsRecogidos: 4, palletsEntregados: 4, entregas: 1, entregasConVisita: 1 });
    expect(f.minTienda).toBeGreaterThanOrEqual(50);
    expect(f.minRuta).toBeGreaterThanOrEqual(58);
    expect(f.minEntregas).toBeGreaterThanOrEqual(20);
    expect(f.millasPlan).toBeGreaterThan(0);
    expect(f.millasGps).toBeGreaterThan(5);
  });
});

describe("recogidas no marcadas", () => {
  const r = camion(parado(TIENDA, 0, 20), viaje(TIENDA, LEJOS, 20, 60));
  const salida = (xs: ReturnType<typeof recogidasSinMarcar>) => xs.map((x) => x.ordenId);

  it("con plan: la marca si la recogida planeada cae en la visita y salió hace 10 min o más", () => {
    const ordenesR = [{ id: "o1", recogida: TIENDA, etaRecogida: min(10) }];
    expect(salida(recogidasSinMarcar({ rastro: r, tiendas: [TIENDA], ordenes: ordenesR, recogidasPropias: [], ahora: min(20 + MINUTOS_PARA_AUTOMARCAR - 2) }))).toEqual([]);
    const x = recogidasSinMarcar({ rastro: r, tiendas: [TIENDA], ordenes: ordenesR, recogidasPropias: [], ahora: min(40) });
    expect(salida(x)).toEqual(["o1"]);
    expect(x[0].tienda).toBe("McAllen");
    expect(x[0].salida).toBeGreaterThanOrEqual(min(20));
    expect(x[0].salida).toBeLessThan(min(22));
  });

  it("con plan de un segundo viaje (más tarde), no la marca", () => {
    expect(recogidasSinMarcar({ rastro: r, tiendas: [TIENDA], ordenes: [{ id: "o9", recogida: TIENDA, etaRecogida: min(240) }], recogidasPropias: [], ahora: min(60) })).toEqual([]);
  });

  it("sin plan: solo si el chofer marcó otra recogida él mismo en esa visita", () => {
    const o = [{ id: "o1", recogida: TIENDA, etaRecogida: null }];
    expect(recogidasSinMarcar({ rastro: r, tiendas: [TIENDA], ordenes: o, recogidasPropias: [], ahora: min(60) })).toEqual([]);
    expect(salida(recogidasSinMarcar({ rastro: r, tiendas: [TIENDA], ordenes: o, recogidasPropias: [min(15)], ahora: min(60) }))).toEqual(["o1"]);
  });

  it("todavía en la tienda, recogida fuera de una tienda, o sin GPS: nada", () => {
    const sigue = camion(viaje(LEJOS, TIENDA, 0, 30), parado(TIENDA, 30, 60));
    const o = [{ id: "o1", recogida: TIENDA, etaRecogida: min(40) }];
    expect(recogidasSinMarcar({ rastro: sigue, tiendas: [TIENDA], ordenes: o, recogidasPropias: [], ahora: min(90) })).toEqual([]);
    expect(recogidasSinMarcar({ rastro: r, tiendas: [TIENDA], ordenes: [{ id: "o1", recogida: CLIENTE, etaRecogida: min(10) }], recogidasPropias: [], ahora: min(60) })).toEqual([]);
    expect(recogidasSinMarcar({ rastro: null, tiendas: [TIENDA], ordenes: o, recogidasPropias: [], ahora: min(90) })).toEqual([]);
  });

  it("pasar por delante (menos de 2 min) no es llegar", () => {
    const pasa = camion(viaje({ lat: TIENDA.lat - 0.03, lng: TIENDA.lng }, { lat: TIENDA.lat + 0.03, lng: TIENDA.lng }, 0, 6));
    expect(recogidasSinMarcar({ rastro: pasa, tiendas: [TIENDA], ordenes: [{ id: "o1", recogida: TIENDA, etaRecogida: min(3) }], recogidasPropias: [], ahora: min(60) })).toEqual([]);
  });
});

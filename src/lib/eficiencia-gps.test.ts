import { describe, it, expect } from "vitest";
import { tiempoGpsDelInforme, tiemposGpsPorDia } from "./eficiencia-gps";
import { kpisDeChoferes, manejoDeLaOrden } from "./kpi-de-choferes";
import type { InformeDelDia, ParadaDelInforme } from "./reportes-choferes/dia";
import type { Delivery, DriverShift } from "./types";

const H = 3_600_000;
const t0 = new Date(2026, 11, 8, 8, 0).getTime();
const parada = (p: Partial<ParadaDelInforme>): ParadaDelInforme => ({ tipo: "D", fuente: "camion", llegada: null, salida: null, ...p } as unknown as ParadaDelInforme);
const informe = (paradas: ParadaDelInforme[], extra: Partial<InformeDelDia["rastro"]> = {}, primeraSalida: number | null = null): InformeDelDia => ({
  fecha: "2026-12-08", choferId: "x", chofer: "Ana",
  rastro: { fuente: "camion", camion: "T1", puntos: 900, desde: t0, hasta: t0 + 10 * H, huecos: 0, escaso: false, ...extra },
  paradas, visitas: [], orden: { comparadas: 0, fueraDeOrden: 0 }, plan: { millas: null, minutos: null, tramos: 0, tramosEstimados: 0, paradas: 0 },
  real: { millasEntreParadas: null, minutosManejando: null, millasDelDia: null, primeraSalida, primeraLlegada: null, ultimaSalida: null },
  parado: { minutos: null, veces: 0, ratos: [] }, toques: { propios: 0, conPosicion: 0, enLaParada: 0, deOtraPersona: 0 },
} as InformeDelDia);

describe("tiempoGpsDelInforme", () => {
  it("de la salida de la primera recogida a la salida de la última entrega, solo con horas del GPS", () => {
    const r = tiempoGpsDelInforme(informe([
      parada({ tipo: "P", salida: t0 + H }), parada({ tipo: "P", salida: t0 + 0.5 * H }),
      parada({ tipo: "D", llegada: t0 + 2 * H, salida: t0 + 2.5 * H }),
      parada({ tipo: "D", llegada: t0 + 4 * H, salida: null }),
      parada({ tipo: "D", fuente: "toque_cierre", salida: t0 + 9 * H }), // un toque no cuenta
    ]));
    expect(r).toEqual({ inicio: t0 + 0.5 * H, fin: t0 + 4 * H, fuente: "camion" });
  });
  it("rastro escaso o sin rastro: sin dato; sin recogida vista, vale la salida del sitio donde empezó", () => {
    expect(tiempoGpsDelInforme(informe([parada({ tipo: "P", salida: t0 })], { escaso: true }))).toBeNull();
    expect(tiempoGpsDelInforme(informe([], { fuente: null }))).toBeNull();
    expect(tiempoGpsDelInforme(informe([parada({ tipo: "D", salida: t0 + H })], {}, t0))).toEqual({ inicio: t0, fin: t0 + H, fuente: "camion" });
  });
});

describe("Efficiency con GPS (más alto = mejor)", () => {
  const orden = (p: Partial<Delivery>): Delivery => ({
    id: "o" + Math.random(), stage: "delivered", assigned_driver: "Ana", delivery_date: "2026-12-08", created_at: "2026-12-01T12:00:00Z",
    order_type: "Customer", is_training: false, est_pallets: 2, actual_pallets: null, route_duration: "20 min", route_miles: 10,
    pod_delivered_at: null, pickup_gps_at: null, photo_count: 0, photos: null, redelivery_of: null, ...p,
  } as unknown as Delivery);
  const base = { turnos: [] as DriverShift[], incidentes: [], nombrePorId: () => "Ana", desde: "2026-12-01", hasta: "2026-12-31", diaLocal: () => "2026-12-08" };

  it("esperados ÷ reales del GPS; sin GPS no hay puntaje aunque haya marcas", () => {
    // Esperados: 2 paradas × (20 + 2×7 + 5) = 78 min. Reales GPS: 60 min → 1.3, que se queda en 1 (100 %, 16-dic: entre 0 y 1).
    const ordenes = [orden({ pod_delivered_at: new Date(t0).toISOString() }), orden({ pod_delivered_at: new Date(t0 + 5 * H).toISOString() })];
    const sin = kpisDeChoferes({ ...base, ordenes })[0];
    expect(sin.eficiencia).toBeNull();
    expect(sin.diasConParadas).toBe(1);
    const gps = tiemposGpsPorDia([informe([parada({ tipo: "P", salida: t0 }), parada({ tipo: "D", salida: t0 + H })])]);
    const con = kpisDeChoferes({ ...base, ordenes, gps })[0];
    expect(con.detalle[0]).toMatchObject({ esperadosMin: 78, realesMin: 60, eficiencia: 1, fuenteReal: "camion", finPorTurno: false });
    expect(con.eficiencia).toBe(1);
    expect(con.diasConEficiencia).toBe(1);
  });
  it("sin entrega vista por el GPS, el fin es el del turno", () => {
    const ordenes = [orden({})];
    const gps = tiemposGpsPorDia([informe([parada({ tipo: "P", salida: t0 })])]);
    const turnos = [{ driver_id: "x", started_at: new Date(t0 - H).toISOString(), ended_at: new Date(t0 + 2 * H).toISOString() }] as unknown as DriverShift[];
    const k = kpisDeChoferes({ ...base, ordenes, gps, turnos })[0];
    expect(k.detalle[0]).toMatchObject({ realesMin: 120, finPorTurno: true });
  });
  it("sin route_duration, el manejo se estima por línea recta (recogida o tienda → entrega)", () => {
    const d = orden({ route_duration: null, pickup_lat: null, pickup_lng: null, store: "RDZ McAllen", delivery_lat: 26.1948, delivery_lng: -98.1836 } as Partial<Delivery>);
    const m = manejoDeLaOrden(d, [{ name: "RDZ McAllen", lat: 26.2034, lng: -98.23 }]);
    expect(m.estimado).toBe(true);
    expect(m.min).toBeGreaterThan(0);
    expect(manejoDeLaOrden(orden({ route_duration: null }), []).min).toBeNull();
  });
});

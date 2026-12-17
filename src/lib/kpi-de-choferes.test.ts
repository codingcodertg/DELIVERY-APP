import { describe, it, expect } from "vitest";
import { cambio, HUECO_MUERTO_MIN, kpisDeChoferes, tiemposDelDia } from "./kpi-de-choferes";
import type { Delivery, DriverIncident, DriverShift } from "./types";

// Instantes con el constructor LOCAL: la ventana (`promisedDue`) también es local, así que pasa en cualquier zona.
const at = (dia: string, h: number, m = 0) => { const [y, mo, d] = dia.split("-").map(Number); return new Date(y, mo - 1, d, h, m).toISOString(); };
let n = 0;
const orden = (p: Partial<Delivery>): Delivery => ({
  id: "o" + ++n, order_no: n, stage: "delivered", assigned_driver: "Ana", delivery_date: "2026-11-10", input_date: null,
  created_at: "2026-11-01T12:00:00Z", order_type: "Customer", delivery_windows: "0830-1200", is_training: false,
  route_miles: 10, est_pallets: 2, actual_pallets: null, pod_delivered_at: null, pickup_gps_at: null, pod_signature: null,
  photo_count: 0, photos: null, redelivery_of: null, ...p,
} as unknown as Delivery);
const dia = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const base = { turnos: [] as DriverShift[], incidentes: [] as DriverIncident[], nombrePorId: () => undefined, desde: "2026-11-01", hasta: "2026-11-30", diaLocal: dia };

describe("tiemposDelDia", () => {
  it("minutos por parada = de la primera marca a la última ÷ paradas; huecos largos son tiempo muerto", () => {
    const t0 = new Date(2026, 10, 10, 8, 0).getTime();
    const marcas = [t0, t0 + 30 * 60_000, t0 + 60 * 60_000, t0 + 180 * 60_000]; // hueco de 120 min
    const r = tiemposDelDia(marcas, 3);
    expect(r.minutosPorParada).toBe(60);
    expect(r.muertoMin).toBe(120);
  });
  it("con una sola marca no hay tiempos", () => {
    expect(tiemposDelDia([Date.now()], 1)).toMatchObject({ minutosPorParada: null, muertoMin: null });
  });
  it("un hueco igual al umbral no cuenta", () => {
    expect(tiemposDelDia([0, HUECO_MUERTO_MIN * 60_000], 1).muertoMin).toBe(0);
  });
});

describe("kpisDeChoferes", () => {
  it("cuenta entregas, traslados, pallets, millas ×2, a tiempo solo con POD, y POD completo", () => {
    const ordenes = [
      orden({ pod_delivered_at: at("2026-11-10", 11), pickup_gps_at: at("2026-11-10", 9), photo_count: 2 }), // a tiempo
      orden({ pod_delivered_at: at("2026-11-10", 13), pod_signature: "data:x" }),                              // tarde
      orden({ pod_delivered_at: null }),                                                                       // sin POD: fuera de la base
      orden({ order_type: "Intertienda", pod_delivered_at: at("2026-11-10", 14), actual_pallets: 5 }),          // traslado
      orden({ stage: "canceled" }),
    ];
    const [k] = kpisDeChoferes({ ...base, ordenes });
    expect(k.chofer).toBe("Ana");
    expect(k.entregas).toBe(3);
    expect(k.traslados).toBe(1);
    expect(k.paradas).toBe(4);
    expect(k.pallets).toBe(11);
    expect(k.millas).toBe(80);
    expect(k.baseATiempo).toBe(2);
    expect(k.aTiempoPct).toBe(50);
    expect(k.podPct).toBe(50);
    expect(k.dias).toBe(1);
    expect(k.paradasPorDia).toBe(4);
    // 9:00 → 14:00 = 300 min ÷ 4 paradas; huecos de 2 h (9→11) y de 1 h (11→13 son 2 h; 13→14 1 h) por encima de 45 min.
    expect(k.minutosPorParada).toBe(75);
    expect(k.muertoMin).toBe(120 + 120 + 60);
  });

  it("fallidas: rechazadas del chofer + reentregas cargadas al chofer de la original", () => {
    const original = orden({ assigned_driver: "Beto", delivery_date: "2026-11-12", pod_delivered_at: at("2026-11-12", 10) });
    const ordenes = [
      original,
      orden({ assigned_driver: "Ana", redelivery_of: original.id, delivery_date: "2026-11-14" }),
      orden({ assigned_driver: "Beto", stage: "rejected", delivery_date: "2026-11-13" }),
    ];
    const beto = kpisDeChoferes({ ...base, ordenes }).find((k) => k.chofer === "Beto")!;
    expect(beto.fallidas).toBe(2);
    expect(beto.detalle.find((d) => d.fecha === "2026-11-12")!.fallidas).toBe(1);
  });

  it("días trabajados juntan días con paradas y días con turno; incidentes por nombre con su costo", () => {
    const ordenes = [orden({ pod_delivered_at: at("2026-11-10", 10) })];
    const turnos = [
      { id: "t1", driver_id: "u1", started_at: at("2026-11-11", 8), ended_at: at("2026-11-11", 16) },
      { id: "t2", driver_id: "u1", started_at: at("2026-10-01", 8), ended_at: null },
    ] as DriverShift[];
    const incidentes = [
      { id: "i1", driver_name: "Ana", incident_date: "2026-11-11", cost: 150.5 },
      { id: "i2", driver_name: "Ana", incident_date: "2026-12-01", cost: 999 },
    ] as DriverIncident[];
    const [k] = kpisDeChoferes({ ...base, ordenes, turnos, incidentes, nombrePorId: (id) => (id === "u1" ? "Ana" : undefined) });
    expect(k.dias).toBe(2);
    expect(k.paradasPorDia).toBe(1);
    expect(k.incidentes).toBe(1);
    expect(k.costoIncidentes).toBe(150.5);
  });

  it("órdenes de entrenamiento y fuera del rango no cuentan", () => {
    const ordenes = [orden({ is_training: true }), orden({ delivery_date: "2026-12-05" })];
    expect(kpisDeChoferes({ ...base, ordenes })).toEqual([]);
  });
});

describe("cambio", () => {
  it("diferencia contra el periodo anterior, null si falta uno", () => {
    expect(cambio(80, 75)).toBe(5);
    expect(cambio(null, 3)).toBeNull();
    expect(cambio(2.25, 2)).toBe(0.3);
  });
});

describe("kpisDeChoferes: a qué perfil va cada fila (revisión de seguridad)", () => {
  const perfiles = [{ id: "p-ana", full_name: "Ana" }, { id: "p-jose1", full_name: "José Pérez" }, { id: "p-jose2", full_name: "  josé   pérez " }];
  const idDe = (nombre: string) => { const k = nombre.trim().toLowerCase().replace(/\s+/g, " "); const ids = perfiles.filter((p) => p.full_name.trim().toLowerCase().replace(/\s+/g, " ") === k).map((p) => p.id); return ids.length === 1 ? ids[0] : null; };
  it("un nombre de UN solo perfil lleva su id; dos perfiles con el mismo nombre normalizado no llevan ninguno", () => {
    const r = kpisDeChoferes({ ...base, ordenes: [orden({ assigned_driver: "Ana" }), orden({ assigned_driver: "José Pérez" })], idDe });
    expect(r.find((k) => k.chofer === "Ana")?.choferId).toBe("p-ana");
    expect(r.find((k) => k.chofer === "José Pérez")?.choferId).toBeNull();
  });
  it("días libres por id del perfil; sin id único, falla cerrado", () => {
    const diasLibres = new Map([["p-ana", new Set([base.desde])], ["p-jose1", new Set([base.desde])]]);
    const r = kpisDeChoferes({ ...base, ordenes: [orden({ assigned_driver: "Ana" }), orden({ assigned_driver: "José Pérez" })], idDe, diasLibres });
    expect(r.find((k) => k.chofer === "Ana")?.diasLibres).toBe(1);
    expect(r.find((k) => k.chofer === "José Pérez")?.diasLibres).toBe(0);
    // Llave por nombre ya no cuenta; sin idDe, tampoco.
    expect(kpisDeChoferes({ ...base, ordenes: [orden({ assigned_driver: "Ana" })], idDe, diasLibres: new Map([["Ana", new Set([base.desde])]]) })[0].diasLibres).toBe(0);
    expect(kpisDeChoferes({ ...base, ordenes: [orden({ assigned_driver: "Ana" })], diasLibres })[0].diasLibres).toBe(0);
  });
  it("sin idDe, choferId es null", () => {
    expect(kpisDeChoferes({ ...base, ordenes: [orden({})] })[0].choferId).toBeNull();
  });
});

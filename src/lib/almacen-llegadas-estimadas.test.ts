import { describe, expect, it } from "vitest";
import { firmaDeLasRutas, horasDelChofer, paradasEstimadasDelChofer, type OrdenParaEstimar } from "./almacen-llegadas-estimadas";

const PHARR = { lat: 26.204119, lng: -98.2300 };
const MCALLEN = { lat: 26.2082975, lng: -98.2300 + -0.0 - 0.0 };
const tiendas: Record<string, { lat: number; lng: number }> = { "RDZ Pharr": PHARR, "RDZ McAllen": MCALLEN };
const coords = (n: string | null) => (n ? tiendas[n] ?? null : null);
const o = (id: string, seq: number, lat: number, lng: number, extra: Partial<OrdenParaEstimar> = {}): OrdenParaEstimar =>
  ({ id, store: "RDZ Pharr", pickup_name: "RDZ Pharr", route_seq: seq, est_pallets: 1, delivery_lat: lat, delivery_lng: lng, delivery_duration: "20", pickup_duration: "10", assigned_driver: "Ana", ...extra });

describe("paradasEstimadasDelChofer", () => {
  it("sigue el orden del Gestor (route_seq) y las horas suben", () => {
    const ps = paradasEstimadasDelChofer([o("b", 1, 26.3, -98.16), o("a", 0, 26.25, -98.2)], { capacidad: 10, inicioMin: 510, coordsDeTienda: coords });
    expect(ps.map((p) => p.clave)).toEqual(["P:a", "P:b", "D:a", "D:b"]);
    expect(ps[0].eta).toBe(510);
    for (let i = 1; i < ps.length; i++) expect(ps[i].eta).toBeGreaterThanOrEqual(ps[i - 1].eta);
    expect(ps[3].eta).toBeGreaterThan(ps[2].eta + 20);
  });
  it("respeta pickup_seq: la recogida de b va después de la entrega de a", () => {
    const ps = paradasEstimadasDelChofer([o("a", 0, 26.25, -98.2, { pickup_seq: -0.5 }), o("b", 1, 26.3, -98.16, { pickup_seq: 0.5 })], { capacidad: 10, inicioMin: 510, coordsDeTienda: coords });
    expect(ps.map((p) => p.clave)).toEqual(["P:a", "D:a", "P:b", "D:b"]);
  });
  it("una parada sin punto no rompe el reloj", () => {
    const ps = paradasEstimadasDelChofer([o("a", 0, NaN, NaN)], { capacidad: 10, inicioMin: 480, coordsDeTienda: () => null });
    expect(ps.map((p) => p.eta)).toEqual([480, 490]);
  });
});

describe("horasDelChofer", () => {
  const ps = [{ clave: "P:a", id: "a", tipo: "P" as const, puesto: 0, eta: 500 }, { clave: "D:a", id: "a", tipo: "D" as const, puesto: 1, eta: 540 }];
  it("usa las del Gestor si están todas", () => {
    const r = horasDelChofer(ps, new Map([["P:a", 495], ["D:a", 530]]));
    expect(r.estimada).toBe(false);
    expect(r.horas.get("D:a")).toBe(530);
  });
  it("si falta una, toda la ruta estimada", () => {
    const r = horasDelChofer(ps, new Map([["P:a", 495]]));
    expect(r.estimada).toBe(true);
    expect(r.horas.get("P:a")).toBe(500);
  });
});

describe("firmaDeLasRutas", () => {
  it("cambia al reasignar o reordenar, no por el orden del arreglo", () => {
    const a = o("a", 0, 1, 1), b = o("b", 1, 1, 1);
    expect(firmaDeLasRutas([a, b])).toBe(firmaDeLasRutas([b, a]));
    expect(firmaDeLasRutas([a, b])).not.toBe(firmaDeLasRutas([{ ...a, assigned_driver: "Luis" }, b]));
    expect(firmaDeLasRutas([a, b])).not.toBe(firmaDeLasRutas([{ ...a, route_seq: 2 }, b]));
  });
});

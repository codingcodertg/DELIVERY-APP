import { describe, expect, it } from "vitest";
import { cuentaPorVendedor, direccionesDemo, direccionesIncorrectas, esDireccionMalaValida, type OrdenParaDireccion } from "./direccion-incorrecta-ventas";
import { calculaKpis } from "./faltas-de-ventas";

const personas = [{ id: "u-drv", full_name: "Diego Driver" }, { id: "u-log", full_name: "Lola Logistica" }];
const orden = (id: string, p: Partial<OrdenParaDireccion> = {}): OrdenParaDireccion => ({
  id, assigned_driver: "Diego Driver", assigned_sales_rep: "u-ana", created_by: "u-x", store: "RDZ Pharr", order_code: id, ...p,
});
const ev = (o: string, by: string | null, at = "2026-12-05T18:00:00Z", kind = "wrong_address") => ({ delivery_id: o, kind, created_by: by, created_at: at });
const base = { personas, desde: "2026-12-01", hasta: "2026-12-07" };

describe("direccionesIncorrectas", () => {
  it("cuenta solo lo que reportó el chofer asignado, una vez por orden, cargado al vendedor responsable", () => {
    const r = direccionesIncorrectas({ ...base,
      ordenes: [orden("o1"), orden("o2"), orden("o3", { assigned_sales_rep: null, created_by: "u-beto" })],
      eventos: [ev("o1", "u-drv"), ev("o1", "u-drv", "2026-12-06T18:00:00Z"), ev("o2", "u-log"), ev("o3", "u-drv"), ev("o3", "u-drv", undefined, "delivered")] });
    expect(r.map((d) => [d.deliveryId, d.salespersonId])).toEqual([["o1", "u-ana"], ["o3", "u-beto"]]);
    expect(cuentaPorVendedor(r).get("u-ana")).toBe(1);
  });
  it("sin perfil único del chofer, de práctica, fuera del rango o de otra tienda: no cuenta", () => {
    const dobles = [...personas, { id: "u-drv2", full_name: "diego  driver" }];
    expect(direccionesIncorrectas({ ...base, personas: dobles, ordenes: [orden("o1")], eventos: [ev("o1", "u-drv")] })).toHaveLength(0);
    expect(direccionesIncorrectas({ ...base, ordenes: [orden("o1", { is_training: true })], eventos: [ev("o1", "u-drv")] })).toHaveLength(0);
    expect(direccionesIncorrectas({ ...base, ordenes: [orden("o1")], eventos: [ev("o1", "u-drv", "2026-12-09T18:00:00Z")] })).toHaveLength(0);
    expect(direccionesIncorrectas({ ...base, tienda: "RDZ Edinburg", ordenes: [orden("o1")], eventos: [ev("o1", "u-drv")] })).toHaveLength(0);
  });
  it("el día es el de Brownsville", () => {
    // 2026-12-08 03:00 UTC = 7 dic 21:00 en Brownsville: dentro.
    expect(direccionesIncorrectas({ ...base, ordenes: [orden("o1")], eventos: [ev("o1", "u-drv", "2026-12-08T03:00:00Z")] })).toHaveLength(1);
  });
  it("esDireccionMalaValida falla cerrado sin chofer", () => {
    expect(esDireccionMalaValida({ kind: "wrong_address", created_by: null }, null)).toBe(false);
    expect(esDireccionMalaValida({ kind: "wrong_address", created_by: "a" }, "a")).toBe(true);
  });
  it("en los KPIs va aparte: no suma a Faltas y crea la fila del vendedor si no tenía nada más", () => {
    const filas = calculaKpis({ faltas: [], ordenes: [], desde: "2026-12-01", hasta: "2026-12-07", direccionIncorrecta: new Map([["u-ana", 2]]) });
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ personaId: "u-ana", total: 0, direccionIncorrecta: 2 });
  });
  it("el demo deja fuera la reportada por alguien que no es el chofer", () => {
    const d = direccionesDemo(new Date("2026-12-14T18:00:00Z"));
    const r = direccionesIncorrectas({ ...d, desde: "2026-11-15", hasta: "2026-12-14" });
    expect(r).toHaveLength(3);
    expect(r.some((x) => x.deliveryId === "demo-o-10495")).toBe(false);
  });
});

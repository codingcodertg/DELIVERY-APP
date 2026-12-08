import { describe, expect, it } from "vitest";
import { avisosAlGuardarOrden } from "@/lib/avisos-al-guardar-orden";

const users = [
  { id: "g", role: "manager", store: "RDZ Pharr" },
  { id: "ap", role: "accounting", store: null },
  { id: "sup", role: "warehouse", store: "RDZ Pharr", permissions: ["warehouse_ops_supervisor"] },
  { id: "asoc", role: "warehouse", store: "RDZ Pharr", permissions: [] },
  { id: "sup2", role: "warehouse", store: "RDZ McAllen", permissions: ["warehouse_ops_supervisor"] },
  { id: "v", role: "sales", store: "RDZ Pharr" },
];
const base = { id: "o1", order_no: 10, store: "RDZ Pharr", stage: "pending" };

describe("avisos al guardar una orden (matriz 2026-12-07, filas 6 y 8)", () => {
  it("envío bajo el descuento → gerentes y AP, nunca quien guarda", () => {
    const s = avisosAlGuardarOrden({ antes: null, despues: { ...base, delivery_fee: 40 }, descuento: 50, users, actorId: "v", tiendas: [] });
    expect(s.filter((x) => x.kind === "fee_below_discount").map((x) => x.user_id).sort()).toEqual(["ap", "g"]);
  });
  it("no repite si ya estaba bajo, y avisa si cruza", () => {
    const ya = avisosAlGuardarOrden({ antes: { delivery_fee: 30, stage: "pending" }, despues: { ...base, delivery_fee: 40 }, descuento: 50, users, actorId: "v", tiendas: [] });
    expect(ya.filter((x) => x.kind === "fee_below_discount")).toEqual([]);
    const cruza = avisosAlGuardarOrden({ antes: { delivery_fee: 60, stage: "pending" }, despues: { ...base, delivery_fee: 40 }, descuento: 50, users, actorId: "v", tiendas: [] });
    expect(cruza.filter((x) => x.kind === "fee_below_discount").length).toBe(2);
  });
  it("entrega programada → solo el supervisor de almacén de esa tienda", () => {
    const s = avisosAlGuardarOrden({ antes: { delivery_date: null, stage: "pending" }, despues: { ...base, delivery_date: "2026-12-10" }, descuento: null, users, actorId: "v", tiendas: [] });
    expect(s.map((x) => [x.user_id, x.kind])).toEqual([["sup", "delivery_scheduled"]]);
  });
  it("un borrador no avisa de nada", () => {
    expect(avisosAlGuardarOrden({ antes: null, despues: { ...base, stage: "draft", delivery_fee: 1, delivery_date: "2026-12-10" }, descuento: 50, users, actorId: "v", tiendas: [] })).toEqual([]);
  });
});

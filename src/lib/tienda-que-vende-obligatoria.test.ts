import { describe, expect, it } from "vitest";
import { escrituraSinTienda, faltaTiendaQueVende, submitBlockers } from "./required";
import type { Delivery, OrderTypeRule } from "./types";

// Roberto (2026-12-17, ayuda en Rutas, PO 15942 Intertienda sin tienda): «make it to where this is required to be
// inputted or they cant save».
const REGLAS: Record<string, OrderTypeRule> = {
  Customer: { storeToStore: false, docRef: "invoice" },
  Intertienda: { storeToStore: true, homeIsDestination: true, docRef: "po" },
  Transfer: { storeToStore: true, docRef: "none" },
  Other: { storeToStore: false, docRef: "none", anyOrigin: true },
};
const base: Partial<Delivery> = { est_pallets: 2, po2: "15942", invoice_num: "1", delivery_fee: 0 };

describe("Store (Sold From) obligatoria", () => {
  it("bloquea el envío en Customer e Intertienda sin tienda", () => {
    for (const order_type of ["Customer", "Intertienda"]) {
      expect(submitBlockers({ ...base, order_type }, REGLAS, []).map((m) => m.key)).toContain("store");
      expect(submitBlockers({ ...base, order_type, store: "McAllen" }, REGLAS, []).map((m) => m.key)).not.toContain("store");
    }
  });
  it("no la pide donde no existe: Transfer (no vende) ni origen libre", () => {
    for (const order_type of ["Transfer", "Other"]) {
      expect(submitBlockers({ ...base, order_type }, REGLAS, []).map((m) => m.key)).not.toContain("store");
      expect(faltaTiendaQueVende({ ...base, order_type }, REGLAS)).toBe(false);
    }
  });
  it("la ficha marca la orden guardada sin tienda", () => {
    expect(faltaTiendaQueVende({ ...base, order_type: "Intertienda", store: "" }, REGLAS)).toBe(true);
    expect(faltaTiendaQueVende({ ...base, order_type: "Intertienda", store: "Pharr" }, REGLAS)).toBe(false);
  });
  it("los proveedores no crean fuera de borrador sin tienda, ni la vacían; un borrador sí se guarda", () => {
    expect(escrituraSinTienda(undefined, { ...base, order_type: "Intertienda", stage: "pending" }, REGLAS).map((m) => m.key)).toEqual(["store"]);
    expect(escrituraSinTienda(undefined, { ...base, order_type: "Intertienda", stage: "draft" }, REGLAS)).toEqual([]);
    const vieja = { ...base, id: "x", order_type: "Intertienda", stage: "approved", store: "McAllen" } as Delivery;
    expect(escrituraSinTienda(vieja, { store: "" }, REGLAS).map((m) => m.key)).toEqual(["store"]);
  });
  it("una vieja ya sin tienda se sigue pudiendo mover (asignar, cambiar etapa) sin reventar", () => {
    const vieja = { ...base, id: "x", order_type: "Intertienda", stage: "approved", store: null } as unknown as Delivery;
    expect(escrituraSinTienda(vieja, { assigned_driver: "Diego" }, REGLAS)).toEqual([]);
    expect(escrituraSinTienda(vieja, { stage: "ready" }, REGLAS)).toEqual([]);
  });
});

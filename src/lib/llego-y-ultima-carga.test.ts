import { describe, expect, it } from "vitest";
import type { Delivery } from "./types";
import { ordenesQueLlegaron, PESTANA_LLEGO } from "./llego-pestana";
import { filasDeOrdenes, cuentasDeOrdenes } from "./filas-de-ordenes";
import { pastillasDeOrdenes } from "./pastillas-de-ordenes";
import { ultimaCarga, textoDeUltimaCarga } from "./leads/ultima-carga";

const reglas = { Intertienda: { storeToStore: true, homeIsDestination: true }, Customer: { storeToStore: false } };
const o = (p: Partial<Delivery>): Delivery => ({ id: "x", order_no: 1, stage: "approved", order_type: "Customer", store: "RDZ Pharr", pickup_name: "RDZ Pharr", delivery_name: "Cliente", delivery_date: null, relay_step: null, sales_order_of: null, is_training: false, ...p } as Delivery);
const it_ = (p: Partial<Delivery>) => o({ order_type: "Intertienda", stage: "delivered", pod_delivered_at: "2026-12-08T15:00:00Z", ...p });

describe("«Llegó»: órdenes de cliente cuyo material ya llegó de otra tienda y siguen en Programmed", () => {
  const lista = [
    // Customer Sales Order: factura F1 con dos SO entregadas → llegó.
    o({ id: "F1", order_no: 101 }), it_({ id: "S1", order_no: 102, sales_order_of: "F1", sales_order_tab: 1 }),
    it_({ id: "S2", order_no: 103, sales_order_of: "F1", sales_order_tab: 2, stage: "canceled" }),
    // F2: una SO todavía en camino → no.
    o({ id: "F2", order_no: 104 }), it_({ id: "S3", order_no: 105, sales_order_of: "F2", stage: "picked_up" as Delivery["stage"] }),
    // F3: ya en Preparing → sale de la pestaña.
    o({ id: "F3", order_no: 106, stage: "fulfilling" }), it_({ id: "S4", order_no: 107, sales_order_of: "F3" }),
    // Intertienda Customer: paso a entregado, paso b (al cliente) en Programmed → llegó.
    it_({ id: "Ra", order_no: 108, order_suffix: "a", relay_step: 1, order_type: "Customer" }),
    o({ id: "Rb", order_no: 108, order_suffix: "b", relay_step: 2 }),
    // Transfer por relevo: el paso b va a otra tienda → no es de cliente.
    it_({ id: "Ta", order_no: 109, order_suffix: "a", relay_step: 1 }),
    o({ id: "Tb", order_no: 109, order_suffix: "b", relay_step: 2, order_type: "Intertienda" }),
    // Orden de cliente con stock desde el principio (sin SO ni relevo) → es Programmed, no Llegó.
    o({ id: "P", order_no: 110 }),
    // De otra tienda.
    o({ id: "F4", order_no: 111, store: "RDZ McAllen", pickup_name: "RDZ McAllen" }), it_({ id: "S5", order_no: 112, sales_order_of: "F4" }),
  ];
  it("solo las que esperaban material y ya lo tienen, en mi tienda", () => {
    expect(ordenesQueLlegaron(lista, { reglas, misTiendas: ["rdz pharr"] }).map((d) => d.id).sort()).toEqual(["F1", "Rb"]);
  });
  it("admin y logística (null) ven todas las tiendas", () => {
    expect(ordenesQueLlegaron(lista, { reglas, misTiendas: null }).map((d) => d.id).sort()).toEqual(["F1", "F4", "Rb"]);
  });
  it("la pastilla sale y cuenta lo mismo que enseña", () => {
    const llegadas = ordenesQueLlegaron(lista, { reglas, misTiendas: null });
    const listas = { visibles: [], conPendientes: [], atrasadas: [], llegadas };
    const c = cuentasDeOrdenes(listas, PESTANA_LLEGO, () => true, reglas);
    expect(filasDeOrdenes(listas, PESTANA_LLEGO, () => false, reglas)).toHaveLength(c[PESTANA_LLEGO]);
    const p = pastillasDeOrdenes({ etapas: [], todasAprueban: false, cuentas: c, filtro: PESTANA_LLEGO, pendientesSinTienda: false });
    expect(p[p.length - 1]).toMatchObject({ key: PESTANA_LLEGO, cuenta: 3, activa: true });
  });
});

describe("pastillas de Órdenes: el orden de Roberto (2026-12-15)", () => {
  it("admin: Draft, PEND APPR, Rejected, PEND MAT, Arrived, y luego el resto", () => {
    const etapas = ["draft", "pending_material", "pending", "rejected", "approved", "fulfilling", "ready", "picked_up", "delivered", "canceled"];
    const p = pastillasDeOrdenes({ etapas, todasAprueban: false, cuentas: {}, filtro: "all", pendientesSinTienda: false }).map((x) => x.key);
    expect(p.slice(0, 7)).toEqual(["all", "draft", "pending", "rejected", "pending_material", PESTANA_LLEGO, "approved"]);
    expect(p.filter((k) => k === PESTANA_LLEGO)).toHaveLength(1);
  });
  it("un rol con su propio orden no cambia: Arrived al final", () => {
    const p = pastillasDeOrdenes({ etapas: ["pending", "pending_material", "draft"], todasAprueban: false, cuentas: {}, filtro: "all", pendientesSinTienda: false }).map((x) => x.key);
    expect(p.slice(0, 4)).toEqual(["all", "pending", "pending_material", "draft"]);
    expect(p[p.length - 1]).toBe(PESTANA_LLEGO);
  });
});

describe("Leads: última carga", () => {
  it("toma la fecha más nueva de last_seen_at o imported_at", () => {
    expect(ultimaCarga([{ imported_at: "2026-11-24T10:00:00Z" }, { last_seen_at: "2026-12-01T14:48:12Z", imported_at: "2026-11-17T10:00:00Z" }])).toBe("2026-12-01T14:48:12Z");
    expect(ultimaCarga([])).toBeNull();
    expect(textoDeUltimaCarga(null, "en")).toBe("no imports yet");
  });
});

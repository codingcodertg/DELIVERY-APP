import { describe, expect, it } from "vitest";
import { documentosPendientes, etiquetaDePendiente, facturaPendiente } from "./documento-pendiente";
import type { OrderTypeRule } from "./types";

/**
 * Una SO (Intertienda que surte una Customer Sales Order, `sales_order_of`) no persigue factura: la factura es de la
 * fila del cliente. Las Intertiendas sueltas siguen con «Factura pendiente» (D-465).
 */
const REGLAS: Record<string, OrderTypeRule> = {
  Customer: { docRef: "invoice", storeToStore: false },
  Intertienda: { docRef: "po", storeToStore: true, homeIsDestination: true },
};
const base = { stage: "ready" as const, order_type: "Intertienda", invoice_num: null, po2: null, estimate_num: null, so_num: "SO-7781" };

describe("la SO de una Customer Sales Order no sale en «Factura pendiente»", () => {
  it("SO sin factura: no cuenta en la pestaña y la fila solo pide el PO", () => {
    const so = { ...base, sales_order_of: "factura-1" };
    expect(facturaPendiente(so, REGLAS)).toBe(false);
    expect(documentosPendientes(so, REGLAS).map((p) => etiquetaDePendiente(p, "es"))).toEqual(["PO pendiente"]);
  });
  it("SO con su PO: ninguna pastilla", () => {
    expect(documentosPendientes({ ...base, po2: "PO-1", sales_order_of: "factura-1" }, REGLAS)).toEqual([]);
  });
  it("una Intertienda suelta sigue pidiendo la factura (D-465)", () => {
    const suelta = { ...base, po2: "PO-1" };
    expect(facturaPendiente(suelta, REGLAS)).toBe(true);
    expect(documentosPendientes({ ...suelta, sales_order_of: null }, REGLAS).map((p) => etiquetaDePendiente(p, "es"))).toEqual(["Factura pendiente"]);
  });
  it("la factura del cliente (Customer) sin número sí sale", () => {
    expect(facturaPendiente({ ...base, order_type: "Customer", so_num: null, stage: "approved" }, REGLAS)).toBe(true);
  });
});

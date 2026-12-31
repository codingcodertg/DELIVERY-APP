import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mkDelivery as orden } from "./__fixtures";
import { facturaVacia, filasAlGuardar, pestanaVacia, todoLoQueFalta, type Contexto } from "./formulario-nuevo-borrador";
import { columnasDeOrdenesEnElGestor, etiquetaDelFiltroDeTipo, tipoQueSeLee, valorDelTipoEnElGestor } from "./gestor/tipo-en-el-gestor";
import { notificationsForStage } from "./notifications";
import { esMia } from "./ordenes-visibles";
import { eligeVendedorEnSalesOrder } from "./sales-reps";
import { htmlDelComprobante } from "./slip";
import { tarifaPorVendedor } from "./tarifa-por-vendedor";
import type { Delivery, Profile, Settings } from "./types";
import { deliveryColumns, orderOwner } from "./utils";
import { ventasVeLaOrden } from "./visibilidad-ventas";

/** Pedido del dueño, 2026-12-28. Personas y tiendas inventadas. */
const lee = (f: string) => readFileSync(join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const REGLAS = { Customer: { storeToStore: false, docRef: "invoice" as const }, Intertienda: { storeToStore: true, homeIsDestination: true, docRef: "po" as const } };
const o = (x: Partial<Delivery>) => ({ order_type: "Intertienda", store: "Norte", pickup_name: "Norte", delivery_name: "Sur", relay_step: null, sales_order_of: null, ...x }) as Delivery;
const stock = o({}), so = o({ sales_order_of: "factura" }), paso = o({ relay_step: 1, store: "Sur" });

describe("la Intertienda de stock se lee «Stock para tienda»", () => {
  it("la de stock, también en un relevo por su tienda dueña (475); la SO de una factura y los demás tipos, igual que antes", () => {
    expect([tipoQueSeLee(stock, REGLAS, "es"), tipoQueSeLee(stock, REGLAS, "en")]).toEqual(["Stock para tienda", "For Stock from Store"]);
    expect(tipoQueSeLee(paso, REGLAS, "es")).toBe("Stock para tienda");
    expect(tipoQueSeLee(so, REGLAS, "es")).toBe("Intertienda");
    for (const t of ["Customer", "Transfer", "Proveedor"]) expect(tipoQueSeLee(o({ order_type: t }), REGLAS, "es")).toBe(t);
    expect(tipoQueSeLee(o({ order_type: null as never }), REGLAS, "es")).toBe("");
  });
  it("el filtro conserva el valor guardado y solo cambia el rótulo; si trae también SO, dice los dos", () => {
    expect(etiquetaDelFiltroDeTipo("Intertienda", [stock, o({ order_type: "Customer" })], REGLAS, "es")).toBe("Stock para tienda");
    expect(etiquetaDelFiltroDeTipo("Intertienda", [so, stock], REGLAS, "en")).toBe("For Stock from Store / Intertienda");
    expect(etiquetaDelFiltroDeTipo("Intertienda", [so], REGLAS, "en")).toBe("Intertienda");
    expect(etiquetaDelFiltroDeTipo("Customer", [], REGLAS, "en")).toBe("Customer");
    expect(lee("components/OrdersTable.tsx")).toContain('{ key: "type", en: "Type", es: "Tipo", value: (d) => d.order_type,');
  });
  it("el Gestor lo lee igual sin cambiar su valor", () => {
    expect(valorDelTipoEnElGestor(stock, REGLAS)).toBe("Stock");
    const [c] = columnasDeOrdenesEnElGestor([{ key: "type", value: null as unknown, cell: null as unknown }], REGLAS, "es");
    expect((c.cell as (d: Delivery) => string)(stock)).toBe("Stock para tienda");
  });
  it("el comprobante impreso lo dice; el CSV y el Excel siguen con el valor guardado", () => {
    const ajustes = { app_name: "Demo", stores: [], order_type_rules: REGLAS } as unknown as Settings;
    expect(htmlDelComprobante(orden({ order_type: "Intertienda", store: "Norte", delivery_name: "Sur" }), ajustes, [], "es")).toContain("<td>Stock para tienda</td>");
    expect(deliveryColumns(orden({ order_type: "Intertienda" })).find(([k]) => k === "Order Type")?.[1]).toBe("Intertienda");
    expect(lee("lib/export.ts")).toContain('get: (d) => d.order_type ?? ""');
  });
});

describe("Customer Sales Order: el vendedor lo elige quien no es de ventas", () => {
  const ctx = (x: Partial<Contexto> = {}): Contexto => ({ me: { id: "oficina", full_name: "Olga Oficina", store: "Sur" }, tiendas: [], tipoCliente: "Customer", tipoIntertienda: "Intertienda", ...x });
  const filas = (x?: Partial<Contexto>) => { const r = filasAlGuardar("customer_sales_order", facturaVacia(), [pestanaVacia(), pestanaVacia()], ctx(x)); return [r.factura, ...r.ventas].map((d) => d.assigned_sales_rep); };
  it("office, gerente, admin y logística lo eligen; ventas no lo ve", () => {
    expect(["accounting", "manager", "admin", "logistics", "sales"].map(eligeVendedorEnSalesOrder)).toEqual([true, true, true, true, false]);
  });
  it("la factura y todas sus SO quedan a nombre del elegido; sin elegir, de nadie; ventas, a su nombre", () => {
    expect(filas({ vendedor: "ventas-1" })).toEqual(["ventas-1", "ventas-1", "ventas-1"]);
    expect(filas({ vendedor: null })).toEqual([null, null, null]);
    expect(filas()).toEqual(["oficina", "oficina", "oficina"]);
  });
  it("sin vendedor no se guarda, y se dice", () => {
    const falta = (v: boolean) => todoLoQueFalta("customer_sales_order", facturaVacia(), [pestanaVacia()], v).map((x) => x.es);
    expect(falta(true)[0]).toBe("Factura: Vendedor");
    expect(falta(false)).not.toContain("Factura: Vendedor");
  });
  it("la orden es del elegido: sus órdenes, sus avisos y su tarifa; no de quien la capturó", () => {
    const d = orden({ created_by: "oficina", assigned_sales_rep: "ventas-1", order_type: "Customer", stage: "approved", delivery_fee: 80 });
    expect(orderOwner(d)).toBe("ventas-1");
    expect(ventasVeLaOrden({ miId: "ventas-1", orden: d })).toBe(true);
    expect(ventasVeLaOrden({ miId: "ventas-2", orden: d })).toBe(false);
    expect(esMia(d, { id: "ventas-1" })).toBe(true);
    expect(tarifaPorVendedor([d], (id) => id).map((f) => [f.id, f.ordenes, f.cobrado])).toEqual([["ventas-1", 1, 80]]);
    const avisos = notificationsForStage({ stage: "delivered", order_no: 1, delivery_id: "x", creatorId: orderOwner(d), actorId: "chofer", users: [] as Profile[] });
    expect(avisos.map((a) => a.user_id)).toEqual(["ventas-1"]);
  });
});

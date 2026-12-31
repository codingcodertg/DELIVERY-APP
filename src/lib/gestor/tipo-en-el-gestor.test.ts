import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { filtraFilas, opcionesDeFiltro } from "@/lib/orden-y-filtro";
import { celdaPropiaDelPlan } from "@/lib/route-plan/celdas-del-plan";
import type { Delivery } from "@/lib/types";
import { etiquetaDelGestor, valorDelGestor } from "@/lib/valores-del-gestor";
import { columnasDeOrdenesEnElGestor, tipoDeTraslado, tipoEnElGestor } from "./tipo-en-el-gestor";

const REGLAS = {
  Customer: { storeToStore: false, docRef: "invoice" as const }, Transfer: { storeToStore: true, docRef: "estimate" as const },
  Intertienda: { storeToStore: true, docRef: "any" as const, homeIsDestination: true }, Proveedor: { storeToStore: false, hasCustomer: false, docRef: "hidden" as const },
};
/** Inventadas: ninguna es una orden real. */
const o = (x: Partial<Delivery>) => ({ order_type: "Intertienda", store: "Tienda Sur", pickup_name: "Tienda Norte", delivery_name: "Tienda Sur", relay_step: null, sales_order_of: null, ...x }) as Delivery;
const stock = o({ id: "1" }), venta = o({ id: "2", sales_order_of: "factura-1" }), cliente = o({ id: "3", order_type: "Customer", delivery_name: "Ana Cliente" });

describe("una Intertienda se lee Stock u Orden de venta", () => {
  it("con factura detrás es Orden de venta; lo demás es Stock, también el relevo que pasa por su tienda dueña (475)", () => {
    expect(tipoDeTraslado(venta, REGLAS)).toBe("Sales order");
    expect(tipoDeTraslado(o({ relay_step: 1 }), REGLAS)).toBe("Stock");
    expect(tipoDeTraslado(stock, REGLAS)).toBe("Stock");
  });
  it("un relevo normal por una tercera tienda es Stock, aunque `subtipoDeIntertienda` no sepa decirlo", () => {
    expect(tipoDeTraslado(o({ relay_step: 1, delivery_name: "Tienda Este" }), REGLAS)).toBe("Stock");
  });
  it("no se adivina por la factura, el PO ni las notas", () => {
    expect(tipoDeTraslado(o({ invoice_num: "INV-9001", po2: "PO-1", delivery_notes: "sales order" }), REGLAS)).toBe("Stock");
  });
  it("los demás tipos se leen como siempre; el renombrado se reconoce por sus reglas", () => {
    for (const t of ["Customer", "Transfer", "Proveedor"]) expect(tipoEnElGestor(o({ order_type: t }), REGLAS, "es")).toBe(t);
    expect(tipoEnElGestor(o({ order_type: null as never }), REGLAS, "en")).toBe("—");
    expect(tipoDeTraslado(o({ order_type: "Entre tiendas" }), { "Entre tiendas": REGLAS.Intertienda })).toBe("Stock");
    expect([tipoEnElGestor(venta, REGLAS, "en"), tipoEnElGestor(venta, REGLAS, "es")]).toEqual(["Sales order", "Orden de venta"]);
  });
});

describe("ordenar y filtrar por el tipo", () => {
  const de = (lang: "en" | "es") => ({ catalogo: columnasDeOrdenesEnElGestor([{ key: "type", value: (d: Delivery) => d.order_type, cell: (d: Delivery) => d.order_type }], REGLAS, lang), ctx: undefined });
  const filas = [stock, venta, cliente];
  it.each(["type", "p_type"])("%s: se eligen por separado, y cambiar de idioma no vacía la lista", (clave) => {
    const valor = (lang: "en" | "es") => (k: string, d: Delivery) => valorDelGestor(k, d, de(lang));
    const rotulos = opcionesDeFiltro(filas, (d) => valor("es")(clave, d), etiquetaDelGestor(clave, de("es"))).map((x) => JSON.stringify(x));
    for (const r of ["Stock para tienda", "Orden de venta", "Customer"]) expect(rotulos.some((x) => x.includes(r))).toBe(true);
    expect(rotulos.join()).not.toContain("Intertienda");
    const marcada = opcionesDeFiltro([venta], (d) => valor("en")(clave, d)).map((x) => x.key);
    expect(filtraFilas(filas, { [clave]: new Set(marcada) }, valor("es")).map((d) => d.id)).toEqual(["2"]);
  });
  it("ningún filtro se guarda entre sesiones: no hay valores «Intertienda» viejos que convertir", () => {
    expect(readFileSync(join(process.cwd(), "src/lib/use-orden-y-filtro.ts"), "utf8")).not.toMatch(/localStorage|user_prefs|savePref/);
  });
});

describe("la columna del plan", () => {
  const plan = (d: Delivery, es = true) => celdaPropiaDelPlan("pl_clase", d, { reglas: REGLAS, tiendas: [], conocidas: [], es });
  it("Stock para tienda, Orden de venta, y lo que no es Intertienda con su nombre", () => {
    expect(plan(stock)).toBe("Stock para tienda");
    expect(plan(venta)).toBe("Orden de venta");
    expect(plan(o({ order_type: "Customer", relay_step: 1 }))).toBe("Orden de venta");
    expect(plan(o({ order_type: "Transfer" }))).toBe("Transfer");
    expect(plan(o({ order_type: "Customer", relay_step: 1, delivery_name: "Tienda Este" }), false)).toBe("Transfer");
  });
});

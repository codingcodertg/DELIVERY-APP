import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { borradorDeReentrega } from "./order-sites";
import { avisoSinFactura, resumenSinTienda } from "./factura-obligatoria";
import { origenesPermitidos } from "./origen-libre";
import { escrituraSinTienda, faltaTiendaQueVende, origenDeLaCopia, submitBlockers, textoDeBloqueo } from "./required";
import type { Delivery, OrderTypeRule } from "./types";

// La de Intertienda es la de producción (2026-12-26), con «Origen libre» marcado. Las demás son las formas conocidas de cada tipo.
const REGLAS: Record<string, OrderTypeRule> = {
  Customer: { docRef: "invoice", storeToStore: false },
  Intertienda: { docRef: "po", anyOrigin: true, storeToStore: true, homeIsDestination: true },
  Transfer: { docRef: "none", storeToStore: true },
  Other: { docRef: "none", anyOrigin: true, storeToStore: false },
  Proveedor: { docRef: "hidden", storeToStore: false, hasCustomer: false },
};
const base: Partial<Delivery> = { est_pallets: 2, po2: "100", invoice_num: "1", delivery_fee: 0, delivery_name: "Tienda Sur", delivery_address: "2 Sur St" };
const claves = (ms: { key: string }[]) => ms.map((m) => m.key);
const orden = (x: Partial<Delivery>) => ({ ...base, id: "x", order_no: 7, ...x }) as Delivery;
const envia = (x: Partial<Delivery>) => claves(submitBlockers({ ...base, ...x }, REGLAS, []));

describe("Intertienda con «Origen libre» (la regla de producción): la tienda es obligatoria", () => {
  const sinNada = { order_type: "Intertienda", store: "", pickup_name: "", pickup_address: "" };
  it("no se envía sin tienda, ni sin nada ni con solo la recogida elegida", () => {
    expect(envia(sinNada)).toEqual(["store"]);
    expect(envia({ ...sinNada, pickup_name: "Tienda Norte", pickup_address: "1 Norte St" })).toEqual(["store"]);
    expect(faltaTiendaQueVende({ ...base, ...sinNada }, REGLAS)).toBe(true);
    expect(envia({ ...sinNada, store: "Tienda Norte" })).toEqual([]);
  });
  it("los proveedores de datos no la crean fuera de borrador; el borrador sí", () => {
    expect(claves(escrituraSinTienda(undefined, { ...base, ...sinNada, stage: "approved" }, REGLAS))).toEqual(["store"]);
    expect(escrituraSinTienda(undefined, { ...base, ...sinNada, stage: "draft" }, REGLAS)).toEqual([]);
  });
  it("«Origen libre» sigue dejando elegir cualquier tienda", () => {
    const yo = { role: "sales", store: "Tienda Sur" } as Parameters<typeof origenesPermitidos>[1];
    expect(origenesPermitidos(["Tienda Norte", "Tienda Este"], yo, REGLAS.Intertienda, null, [])).toEqual(["Tienda Norte", "Tienda Este"]);
  });
  it("el aviso dice qué hacer, en los dos idiomas", () => {
    const b = submitBlockers({ ...base, ...sinNada }, REGLAS, []);
    expect(textoDeBloqueo(b, "en")).toContain("Choose the store");
    expect(textoDeBloqueo(b, "es")).toContain("Elija la tienda");
  });
});

describe("Ninguna orden sale de borrador sin un sitio de recogida", () => {
  it("Transfer usa su recogida; no pide la tienda que vende", () => {
    expect(envia({ order_type: "Transfer" })).toEqual(["pickup_name"]);
    expect(envia({ order_type: "Transfer", pickup_name: "Bodega" })).toEqual([]);
    // La dirección sola no dice la tienda en Routes Manager ni en la hoja del chofer.
    expect(envia({ order_type: "Transfer", pickup_address: "1 Norte St" })).toEqual(["pickup_name"]);
  });
  it("Other y Proveedor: basta el nombre o la dirección tecleada; la tienda no cuenta como recogida", () => {
    expect(envia({ order_type: "Other" })).toEqual(["pickup_name"]);
    expect(envia({ order_type: "Other", store: "Tienda Norte" })).toEqual(["pickup_name"]);
    expect(envia({ order_type: "Other", pickup_address: "9 Obra St" })).toEqual([]);
    expect(envia({ order_type: "Other", pickup_name: "Una bodega" })).toEqual([]);
    expect(envia({ order_type: "Proveedor", store: "Tienda Norte" })).toEqual(["pickup_name"]);
    expect(envia({ order_type: "Proveedor", store: "Tienda Norte", pickup_name: "Fábrica" })).toEqual([]);
  });
  it("en Customer e Intertienda la tienda ya dice dónde se recoge", () => {
    expect(envia({ order_type: "Customer", store: "Tienda Norte" })).toEqual([]);
    expect(envia({ order_type: "Customer" })).toEqual(["store"]);
  });
});

describe("Las órdenes viejas sin tienda siguen su camino", () => {
  const vieja = (stage: string) => orden({ order_type: "Intertienda", stage: stage as Delivery["stage"], store: "", pickup_name: "", pickup_address: "" });
  it("chofer, fecha y cada paso entre etapas vivas", () => {
    expect(escrituraSinTienda(vieja("approved"), { assigned_driver: "Chofer Uno", route_seq: 1 }, REGLAS)).toEqual([]);
    expect(escrituraSinTienda(vieja("approved"), { delivery_date: "2026-12-30" }, REGLAS)).toEqual([]);
    for (const [de, a] of [["pending", "approved"], ["approved", "ready"], ["ready", "picked_up"], ["picked_up", "delivered"], ["approved", "pending"], ["approved", "canceled"]] as const) {
      expect(escrituraSinTienda(vieja(de), { stage: a }, REGLAS), `${de} -> ${a}`).toEqual([]);
    }
  });
  it("pero un borrador o una rechazada no salen así, vayan a donde vayan", () => {
    for (const de of ["draft", "rejected"]) for (const a of ["pending", "approved", "pending_material", "delivered"] as const) {
      expect(claves(escrituraSinTienda(vieja(de), { stage: a }, REGLAS)), `${de} -> ${a}`).toEqual(["store"]);
    }
    expect(escrituraSinTienda(vieja("draft"), { stage: "approved", store: "Tienda Norte" }, REGLAS)).toEqual([]);
  });
  it("vaciar la tienda o la recogida de una orden viva no se guarda", () => {
    const buena = orden({ order_type: "Intertienda", stage: "approved", store: "Tienda Norte", pickup_name: "Tienda Norte" });
    expect(claves(escrituraSinTienda(buena, { store: "" }, REGLAS))).toEqual(["store"]);
    const t = orden({ order_type: "Transfer", stage: "approved", store: "", pickup_name: "Bodega", pickup_address: "" });
    expect(claves(escrituraSinTienda(t, { pickup_name: "" }, REGLAS))).toEqual(["pickup_name"]);
  });
  it("partir la carga o reentregar una vieja no se para; una copia que PIERDE la tienda, sí", () => {
    const madre = vieja("picked_up");
    const resto: Partial<Delivery> = { ...madre, id: undefined, order_suffix: "b", stage: "ready" };
    expect(escrituraSinTienda(undefined, resto, REGLAS, origenDeLaCopia(resto, [madre]))).toEqual([]);
    const otra = borradorDeReentrega(madre, { cargo: "", motivo: "x" });
    expect(escrituraSinTienda(undefined, otra, REGLAS, origenDeLaCopia(otra, [madre]))).toEqual([]);
    const buena = { ...madre, store: "Tienda Norte" } as Delivery;
    expect(claves(escrituraSinTienda(undefined, resto, REGLAS, origenDeLaCopia(resto, [buena])))).toEqual(["store"]);
    // Un borrador sin tienda no sirve de excusa, y una orden nueva no tiene origen.
    expect(claves(escrituraSinTienda(undefined, resto, REGLAS, origenDeLaCopia(resto, [vieja("draft")])))).toEqual(["store"]);
    expect(origenDeLaCopia({ order_type: "Intertienda" }, [madre])).toBeUndefined();
  });
  it("la reentrega lleva el nombre de la recogida: sin él, una Transfer se quedaría sin sitio", () => {
    const t = orden({ order_type: "Transfer", stage: "delivered", store: "", pickup_name: "Bodega", pickup_address: "" });
    const r = borradorDeReentrega(t, { cargo: "", motivo: "x" });
    expect(escrituraSinTienda(undefined, r, REGLAS, origenDeLaCopia(r, [t]))).toEqual([]);
  });
});

describe("La ficha con una orden vieja", () => {
  it("no para a quien no puede poner la tienda (almacén, «desbloquear»), y a los demás se la pide", () => {
    const src = readFileSync(new URL("../components/OrderModal.tsx", import.meta.url), "utf8");
    expect(src).toContain('const deAntes = existing && !salesFields && !esEnvioDeBorrador(existing.stage, "pending")');
    expect(src).toContain("if (blockers.every((m) => !m.conflict && deAntes.has(m.key))) return false;");
  });
});

describe("Acciones en bloque", () => {
  it("el resumen nombra las que se quedaron por la tienda, y solo esas", () => {
    const b = orden({ id: "b", order_no: 8, order_type: "Intertienda", stage: "draft", store: "" });
    const ok = orden({ id: "c", order_no: 9, order_type: "Intertienda", stage: "draft", store: "Tienda Norte" });
    const viva = orden({ id: "d", order_no: 10, order_type: "Intertienda", stage: "pending", store: "" });
    const e = (d: Delivery) => String(d.order_no);
    expect(resumenSinTienda([b, ok, viva], "approved", REGLAS, e, "en")).toContain("not moved: #8. ");
    expect(resumenSinTienda([b, ok, viva], "approved", REGLAS, e, "es")).toContain("no se movieron: #8. ");
    expect(resumenSinTienda([ok, viva], "approved", REGLAS, e, "es")).toBe("");
    expect(avisoSinFactura(escrituraSinTienda(b, { stage: "pending" }, REGLAS), "en")).toContain("Store (Sold From)");
  });
});

describe("La guarda está en cada escritura de los dos proveedores", () => {
  for (const f of ["data-provider.tsx", "local-data-provider.tsx"]) {
    it(`${f}: crear, editar y mover de etapa`, () => {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
      const tramo = (n: string) => { const i = src.indexOf(`const ${n} = useCallback`); return src.slice(i, src.indexOf("\n  const ", i + 10)); };
      for (const n of ["addDelivery", "updateDelivery", "setStage"]) expect(tramo(n), n).toContain("escrituraSinTienda(");
      // Una orden que no está cargada no se para: sin sus datos parecería que le falta la tienda.
      expect(tramo("setStage")).toMatch(/const sinTiendaAlMover = cur(rent)? \? escrituraSinTienda\(.*\) : \[\];/);
    });
  }
});

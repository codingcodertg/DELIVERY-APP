import { describe, expect, it } from "vitest";
import { numeroDeLaOrden, poLimpio } from "./numero-de-la-orden";
import { facturaYId, etiquetaDeOrden as etiquetaDelPlan } from "./route-plan/etiqueta";
import { etiquetaDeOrden, textoDeEtiqueta } from "./etiqueta-de-parada";
import { nombreDeLaOrden } from "./utils";
import { textoQueAbreLaOrden } from "./valores-del-gestor";
import { nombreEnElMapa } from "./gestor/nombre-en-el-mapa";

// D-NEXT — el dueño, 2026-12-08: «la jerarquía: invoice, y si no PO, y si no ID». Caso real: FY540 (Intertienda),
// sin factura, PO 17263, salía como «#FY540» en «Sin asignar».
const t = (en: string, es: string) => es;
const FY540 = { order_no: 2167, order_code: "FY540", invoice_num: null, po2: "17263", order_suffix: null, relay_step: null };
const FX564 = { order_no: 2100, order_code: "FX564", invoice_num: "172636", po2: "17261", order_suffix: null, relay_step: null };
const SOLO_ID = { order_no: 2200, order_code: "FZ001", invoice_num: null, po2: null, order_suffix: null, relay_step: null };

describe("numeroDeLaOrden: factura → PO → ID", () => {
  it("con factura, la factura (aunque tenga PO)", () => {
    expect(numeroDeLaOrden(FX564)).toMatchObject({ tipo: "factura", texto: "172636", po: "17261", codigo: "FX564" });
  });
  it("sin factura y con PO, «PO 17263» (FY540)", () => {
    expect(numeroDeLaOrden(FY540)).toMatchObject({ tipo: "po", texto: "PO 17263", codigo: "FY540" });
  });
  it("sin ninguno, el código", () => {
    expect(numeroDeLaOrden(SOLO_ID)).toMatchObject({ tipo: "id", texto: "#FZ001" });
  });
  it("factura de solo espacios cuenta como vacía", () => {
    expect(numeroDeLaOrden({ ...FY540, invoice_num: "  " }).texto).toBe("PO 17263");
  });
  it("la primera de invoices_extra si invoice_num está vacía; todas si se piden", () => {
    const d = { ...FY540, invoices_extra: ["180001", "180002"] };
    expect(numeroDeLaOrden(d).texto).toBe("180001");
    expect(numeroDeLaOrden({ ...d, invoice_num: "180000" }, { todasLasFacturas: true }).texto).toBe("180000, 180001, 180002");
  });
  it("no duplica el «PO» si alguien lo escribió", () => {
    expect(poLimpio("PO# 123")).toBe("123");
    expect(poLimpio(" po 9 ")).toBe("9");
    expect(poLimpio("PO-88")).toBe("88");
    expect(poLimpio("17261, 17263")).toBe("17261, 17263");
    expect(poLimpio("  ")).toBeNull();
  });
  it("un paso de relevo con factura sigue siendo «Tr-<factura>-a»", () => {
    expect(numeroDeLaOrden({ ...FX564, relay_step: 1, order_suffix: "a" }).texto).toBe("Tr-172636-a");
  });
});

describe("todos los etiquetadores siguen la misma jerarquía", () => {
  it("facturaYId (Gestor: Sin asignar, Todas, paradas, tablero, línea de tiempo)", () => {
    expect(facturaYId(FY540)).toEqual({ principal: "PO 17263", id: "#FY540", esFactura: true, tipo: "po" });
    expect(facturaYId(FX564)).toEqual({ principal: "172636", id: "#FX564", esFactura: true, tipo: "factura" });
    expect(facturaYId(SOLO_ID)).toEqual({ principal: "#FZ001", id: null, esFactura: false, tipo: "id" });
  });
  it("nombreDeLaOrden (diálogos, avisos)", () => {
    expect(nombreDeLaOrden(FY540)).toBe("PO 17263");
    expect(nombreDeLaOrden(SOLO_ID)).toBe("#FZ001");
  });
  it("textoQueAbreLaOrden", () => {
    expect(textoQueAbreLaOrden(FY540)).toEqual({ texto: "PO 17263", esFactura: true });
  });
  it("Recorrido: no dice «(sin factura)» cuando hay PO", () => {
    const e = etiquetaDeOrden(FY540);
    expect(e).toMatchObject({ texto: "PO 17263", suplente: false, po: "17263" });
    expect(textoDeEtiqueta(e, t)).toBe("PO 17263");
    expect(textoDeEtiqueta(etiquetaDeOrden(SOLO_ID), t)).toBe("#FZ001 (sin factura)");
  });
  it("plan de ruta: «#código · PO …»", () => {
    expect(etiquetaDelPlan({ id: "x", ...FY540 }, true)).toBe("#FY540 · PO 17263");
  });
  it("mapa", () => {
    expect(nombreEnElMapa(FY540, t)).toBe("PO 17263");
    expect(nombreEnElMapa(SOLO_ID, t)).toBe("#FZ001 (sin factura)");
  });
});

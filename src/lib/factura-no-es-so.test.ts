import { describe, expect, it } from "vitest";
import { problemaDeFactura as problemaAlAgregarMaterial } from "./agregar-material";
import { puedeAnularEntregada, puedeAnular } from "./constants";
import { AVISO_ES_SO, AVISO_FORMATO, formatoDeFacturaValido, pareceSalesOrder, problemaDeNumeroDeFactura } from "./factura-no-es-so";

describe("factura no es SO (junta 2026-12-16)", () => {
  it("rechaza lo que trae marca de SO", () => {
    for (const v of ["SO 164875", "SO478", "SO# 164854", " SO 164606", "so-164861", "S.O. 164872", "20636 SO 164872", "Sales order 164875"]) {
      expect(problemaDeNumeroDeFactura(v), v).toEqual(AVISO_ES_SO);
    }
  });
  it("rechaza el mismo número que el SO # de la orden", () => {
    expect(pareceSalesOrder("164875", "164875")).toBe(true);
    expect(pareceSalesOrder("164875", "SO# 164875")).toBe(true);
    expect(problemaDeNumeroDeFactura("171234", { soDeLaOrden: "164875" })).toBeNull();
  });
  it("acepta los formatos reales de factura", () => {
    for (const v of ["171234", "12345", "1095", "1487043", "M-56733", "147528, 147527", "100173 / 100206", "100173/ 100206", "100092-100094",
      "171720 172656", "100602 Y 100607", "M-56815/M-57338", "171435 -171436", "146717//148162", "148098,147150, 147794", "INV 171234", "INV-3129", "#171234"]) {
      expect(formatoDeFacturaValido(v), v).toBe(true);
      expect(problemaDeNumeroDeFactura(v), v).toBeNull();
    }
  });
  it("rechaza lo que no es un número de factura", () => {
    for (const v of ["CANCELED", "NO HAY STOCK", "123", "abc 171234"]) expect(problemaDeNumeroDeFactura(v), v).toEqual(AVISO_FORMATO);
  });
  it("agregar material tampoco acepta una SO como factura adicional", () => {
    expect(problemaAlAgregarMaterial("SO 164875", { invoice_num: "171234", invoices_extra: [] })).toBe("es_so");
    expect(problemaAlAgregarMaterial("171235", { invoice_num: "171234", invoices_extra: [] })).toBeNull();
  });
  it("cancelar una entregada: solo el admin, sin tocar puedeAnular", () => {
    expect(puedeAnularEntregada("admin", "delivered")).toBe(true);
    expect(puedeAnularEntregada("manager", "delivered")).toBe(false);
    expect(puedeAnularEntregada("admin", "picked_up")).toBe(false);
    expect(puedeAnular("admin", "delivered")).toBe(false);
  });
  it("no mira lo que no cambió ni lo vacío", () => {
    expect(problemaDeNumeroDeFactura("SO 164616", { antes: "SO 164616" })).toBeNull();
    expect(problemaDeNumeroDeFactura("CANCELED", { antes: "CANCELED " })).toBeNull();
    expect(problemaDeNumeroDeFactura("")).toBeNull();
    expect(problemaDeNumeroDeFactura("SO 1", { antes: "" })).toEqual(AVISO_ES_SO);
  });
});

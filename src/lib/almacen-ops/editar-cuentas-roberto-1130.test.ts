import { describe, expect, it } from "vitest";
import { cuentasDeEdicion, repartoAjustado, repartoAlCambiar, tipoDeReparto } from "./perdida";
import { mensajeDeError } from "../mensaje-de-error";

const c = (boxes: number | null, perBox: number | null, loose: number | null, damaged: number | null, sample: number | null) =>
  cuentasDeEdicion({ boxes, perBox, loose, damaged, sample });

describe("Editar merma: cuentas (ayuda de Roberto, 30 nov)", () => {
  it("total = cajas × piezas/caja + sueltas", () => {
    expect(c(2, 4, 1, 9, 0)).toEqual({ total: 9, problema: null });
  });
  it("rechaza dañadas + muestra que pasan del total (1 caja × 4, 4 + 3)", () => {
    const r = c(1, 4, 0, 4, 3);
    expect(r.total).toBe(4);
    expect(r.problema?.en).toMatch(/equal the total \(4 pcs\).*7/);
  });
  it("acepta 1 dañada + 3 de muestra (CARRARA GOLD) y el tipo es mixto", () => {
    expect(c(1, 4, 0, 1, 3).problema).toBeNull();
    expect(tipoDeReparto({ damaged: 1, sample: 3 })).toBe("mixed");
  });
  it("rechaza negativos, vacíos y piezas/caja < 1", () => {
    expect(c(1, 4, 0, -1, 5).problema).not.toBeNull();
    expect(c(1, 4, 0, null, 0).problema).not.toBeNull();
    expect(c(1, 0, 0, 0, 0).problema?.en).toMatch(/Pieces/);
    expect(c(0, 4, 0, 0, 0).problema?.en).toMatch(/at least 1/);
  });
  it("auto-llenado: al escribir uno, el otro es lo que falta; al cambiar el total se conserva la muestra", () => {
    expect(repartoAlCambiar(4, "sample", 3)).toEqual({ damaged: 1, sample: 3 });
    expect(repartoAjustado(8, { sample: 3 })).toEqual({ damaged: 5, sample: 3 });
    expect(repartoAjustado(2, { sample: 3 })).toEqual({ damaged: 0, sample: 2 });
  });
  it("el error de la base split_shape sale con la regla, no «dato no válido»", () => {
    const e = { code: "23514", message: 'new row for relation "warehouse_reports" violates check constraint "warehouse_reports_split_shape"' };
    expect(mensajeDeError(e, "en")).toMatch(/Damaged \+ sample must add up/);
    expect(mensajeDeError(e, "es")).toMatch(/Dañadas \+ muestra/);
  });
});

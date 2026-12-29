import { describe, expect, it } from "vitest";
import { sinNumeroDeSO } from "./intertienda-cliente";

describe("Stock para tienda: sin SO #", () => {
  it("al elegirlo en una orden nueva, no sale", () => {
    expect(sinNumeroDeSO("Intertienda", "Intertienda")).toBe(true);
    expect(sinNumeroDeSO("Intertienda", "Intertienda", { so_num: " " })).toBe(true);
  });
  it("sigue en los demás tipos, en la SO de una factura y en una orden que ya lo tiene", () => {
    for (const v of ["Customer", "Other", "Intertienda::customer", "", null]) expect(sinNumeroDeSO(v, "Intertienda")).toBe(false);
    expect(sinNumeroDeSO("", null)).toBe(false);
    expect(sinNumeroDeSO("Intertienda", "Intertienda", { sales_order_of: "x" })).toBe(false);
    expect(sinNumeroDeSO("Intertienda", "Intertienda", { so_num: "123" })).toBe(false);
  });
});

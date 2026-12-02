import { describe, expect, it } from "vitest";
import { ingresoDe, ingresoPorMilla, textoPorMilla, veIngresoPorMilla } from "./ingreso-por-milla";

describe("ingreso por milla", () => {
  it("divide y redondea a centavos", () => {
    expect(ingresoPorMilla(100, 8.1)).toBe(12.35);
    expect(textoPorMilla(ingresoPorMilla(100, 8))).toBe("$12.50/mi");
  });
  it("sin millas o sin tarifa: —", () => {
    for (const [i, m] of [[100, 0], [100, null], [null, 10], [100, -3], [100, undefined]] as const) {
      expect(textoPorMilla(ingresoPorMilla(i, m))).toBe("—");
    }
  });
  it("suma tarifas tratando null como 0", () => {
    expect(ingresoDe([{ delivery_fee: 50 }, { delivery_fee: null }, { delivery_fee: 25.5 }])).toBe(75.5);
  });
  it("solo el admin", () => {
    expect(veIngresoPorMilla("admin")).toBe(true);
    for (const r of ["manager", "sales", "driver", "logistics", "accounting", "warehouse"] as const) expect(veIngresoPorMilla(r)).toBe(false);
    expect(veIngresoPorMilla(null)).toBe(false);
  });
});

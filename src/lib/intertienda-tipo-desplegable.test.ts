import { describe, expect, it } from "vitest";
import { opcionesDeTipo, SUFIJO_IT_CLIENTE, valorDelTipo } from "./intertienda-cliente";

const tipos = ["Customer", "Transfer", "Intertienda", "Proveedor", "Other"];

describe("Tipo de orden: Stock para tienda / Intertienda · Customer", () => {
  it("parte Intertienda en dos entradas en su sitio", () => {
    const o = opcionesDeTipo(tipos, "Intertienda", "Customer");
    expect(o.map((x) => x.label)).toEqual(["Customer", "Transfer", "For Stock from Store", "Intertienda · Customer", "Supplier", "Other"]);
    expect(o[2].value).toBe("Intertienda");
    expect(o[3].value).toBe("Intertienda" + SUFIJO_IT_CLIENTE);
  });
  it("sin tipo de cliente o sin Intertienda la lista no cambia", () => {
    expect(opcionesDeTipo(tipos, "Intertienda", null).map((x) => x.value)).toEqual(tipos);
    expect(opcionesDeTipo(tipos, null, "Customer").map((x) => x.value)).toEqual(tipos);
  });
  it("enseña la entrada correcta", () => {
    expect(valorDelTipo("Intertienda", "Intertienda", "Customer", false)).toBe("Intertienda");
    expect(valorDelTipo("Customer", "Intertienda", "Customer", true)).toBe("Intertienda" + SUFIJO_IT_CLIENTE);
    expect(valorDelTipo("Customer", "Intertienda", "Customer", false)).toBe("Customer");
    expect(valorDelTipo(null, "Intertienda", "Customer", true)).toBe("");
  });
});

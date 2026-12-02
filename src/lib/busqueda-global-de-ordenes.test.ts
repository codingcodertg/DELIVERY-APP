import { describe, it, expect } from "vitest";
import { textoParaBuscar, filtroOr, textoSeguro } from "./busqueda-global-de-ordenes";

describe("buscador global de órdenes", () => {
  it("no busca con menos de 3 letras", () => {
    expect(textoParaBuscar("17")).toBeNull();
    expect(textoParaBuscar("  1 ")).toBeNull();
    expect(textoParaBuscar("172800")).toBe("172800");
  });
  it("quita lo que rompería el filtro or", () => {
    expect(textoSeguro("a,b(c)%*")).toBe("a b c");
  });
  it("busca factura, cliente y dirección, y el número interno si es entero", () => {
    const f = filtroOr("172800");
    expect(f).toContain("invoice_num.ilike.%172800%");
    expect(f).toContain("account.ilike.%172800%");
    expect(f).toContain("delivery_address.ilike.%172800%");
    expect(f).toContain("order_no.eq.172800");
    expect(f).toContain("invoices_extra.cs.{172800}");
    expect(filtroOr("smith")).not.toContain("order_no");
  });
});

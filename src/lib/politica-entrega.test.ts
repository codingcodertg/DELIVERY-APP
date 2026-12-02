import { describe, expect, it } from "vitest";
import { cuerpoDePoliticaDeEntrega, fechaDeHoy, htmlDePoliticaDeEntrega } from "./politica-entrega";

describe("política de entrega", () => {
  it("rellena lo que se sabe y escapa el HTML", () => {
    const h = cuerpoDePoliticaDeEntrega("es", { fecha: "12/02/2026", nombre: "Ana <b>", telefono: "956-555-0101", factura: "INV-9" });
    expect(h).toContain("POLÍTICA DE ENTREGA");
    expect(h).toContain("Número de Factura");
    expect(h).toContain("INV-9");
    expect(h).toContain("Ana &lt;b&gt;");
    expect(h).not.toContain("Facturea");
  });
  it("la dirección queda SIEMPRE en blanco (la escribe el cliente)", () => {
    const h = cuerpoDePoliticaDeEntrega("en", { nombre: "Ana" });
    expect(h.match(/data-direccion>&nbsp;</g)?.length).toBe(2);
    expect(h).toContain("DELIVERY POLICY");
  });
  it("documento de imprimir con carta y se imprime al cargar", () => {
    const h = htmlDePoliticaDeEntrega("es", {});
    expect(h).toContain("size:letter");
    expect(h).toContain("window.print()");
  });
  it("fecha mm/dd/aaaa", () => expect(fechaDeHoy(new Date(2026, 11, 2))).toBe("12/02/2026"));
});

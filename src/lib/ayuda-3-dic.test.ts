import { describe, expect, it } from "vitest";
import { opcionesDeTipo, rotuloDelTipo, SUFIJO_IT_CLIENTE } from "./intertienda-cliente";
import { mezclaConVivas } from "./busqueda-global-de-ordenes";

describe("tipo de orden en el idioma de la app (Roberto, 2026-12-03)", () => {
  const tipos = ["Customer", "Intertienda", "Transfer", "Proveedor"];
  it("en inglés «Proveedor» se lee «Supplier»; el valor guardado no cambia", () => {
    const o = opcionesDeTipo(tipos, "Intertienda", "Customer", "en");
    expect(o.find((x) => x.value === "Proveedor")?.label).toBe("Supplier");
    expect(o.map((x) => x.value)).toEqual(["Customer", "Intertienda", "Intertienda" + SUFIJO_IT_CLIENTE, "Transfer", "Proveedor"]);
  });
  it("en español sigue «Proveedor»", () => {
    expect(opcionesDeTipo(tipos, null, null, "es").find((x) => x.value === "Proveedor")?.label).toBe("Proveedor");
    expect(rotuloDelTipo("Otro", "en")).toBe("Other");
    expect(rotuloDelTipo("Customer", "es")).toBe("Customer");
  });
});

describe("buscador global vivo (dueño, 2026-12-03)", () => {
  it("cada fila leída se cambia por su versión viva, sin cambiar orden ni número", () => {
    const leidas = [{ id: "a", v: 1 }, { id: "b", v: 1 }];
    const vivas = [{ id: "b", v: 2 }, { id: "z", v: 9 }];
    expect(mezclaConVivas(leidas, vivas)).toEqual([{ id: "a", v: 1 }, { id: "b", v: 2 }]);
    expect(mezclaConVivas(leidas, [])).toEqual(leidas);
  });
});

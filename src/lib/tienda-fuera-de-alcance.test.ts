import { describe, expect, it } from "vitest";
import { rechazoAlCrear, tiendaFueraDeAlcance } from "./tienda-fuera-de-alcance";
import { leeElCupo } from "./cupo-del-dia";

const oficina = { role: "accounting" as const, visible_stores: ["RDZ McAllen"] };
const RLS = 'new row violates row-level security policy for table "deliveries"';

describe("aviso de tienda sin acceso en una orden nueva", () => {
  it("dice la tienda que vende cuando ninguna de la orden es suya", () => {
    expect(tiendaFueraDeAlcance(oficina, { store: "RDZ Mission", pickup_name: "RDZ Mission", delivery_name: "Un cliente" })).toBe("RDZ Mission");
  });
  it("calla si alguna tienda de la orden es suya, como la política", () => {
    expect(tiendaFueraDeAlcance(oficina, { store: " rdz mcallen " })).toBeNull();
    expect(tiendaFueraDeAlcance(oficina, { store: "RDZ Mission", pickup_name: "RDZ McAllen" })).toBeNull();
    expect(tiendaFueraDeAlcance(oficina, { store: "RDZ Pharr", pickup_name: "RDZ Pharr", delivery_name: "RDZ McAllen" })).toBeNull();
  });
  it("calla sin tiendas marcadas, para el admin y sin tienda elegida", () => {
    expect(tiendaFueraDeAlcance({ role: "sales", visible_stores: null }, { store: "RDZ Mission" })).toBeNull();
    expect(tiendaFueraDeAlcance({ role: "admin", visible_stores: ["RDZ McAllen"] }, { store: "RDZ Mission" })).toBeNull();
    expect(tiendaFueraDeAlcance(oficina, { store: "" })).toBeNull();
  });
  it("el rechazo de la base nombra la tienda; otro error no se toca", () => {
    expect(rechazoAlCrear(RLS, oficina, { store: "RDZ Mission" })?.en).toContain("RDZ Mission");
    expect(rechazoAlCrear(RLS, oficina, { store: "RDZ McAllen" })?.en).toMatch(/check your stores/);
    expect(rechazoAlCrear("duplicate key", oficina, { store: "RDZ Mission" })).toBeNull();
  });
});

describe("el cupo por día solo se pide para quien la base deja leerlo", () => {
  it("los cuatro roles de cupo_de_dias, y nadie más", () => {
    expect(["sales", "manager", "logistics", "admin"].every(leeElCupo)).toBe(true);
    expect(["accounting", "warehouse", "driver", "", null, undefined].some(leeElCupo)).toBe(false);
  });
});

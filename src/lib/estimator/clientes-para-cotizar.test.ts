import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CLIENTES_DEMO, clienteParaCotizar, coincidencias, elegibles, relleno, rotulo, seBusca } from "./clientes-para-cotizar";

/** El Quote Builder elige un cliente ya existente del vendedor (D-784). */

describe("quién puede elegir qué", () => {
  // La regla es la de Clientes (`veLaFila`, 217); aquí solo que se aplica y que los archivados nunca entran.
  it("el vendedor: los suyos y los de su tienda, sin archivados; el admin, todos los vivos", () => {
    expect(elegibles(CLIENTES_DEMO, { id: "u-sales", role: "sales", store: null }).map((c) => c.id)).toEqual([1, 2]);
    // D-NEXT (385): en una tienda con el ajuste encendido ve los de otro vendedor; apagado, no.
    expect(elegibles(CLIENTES_DEMO, { id: "u-otro", role: "sales", store: "RDZ McAllen", tiendasQueVenTodo: ["MCA"] }).map((c) => c.id)).toEqual([3]);
    expect(elegibles(CLIENTES_DEMO, { id: "u-otro", role: "sales", store: "RDZ McAllen", tiendasQueVenTodo: [] }).map((c) => c.id)).toEqual([]);
    expect(elegibles(CLIENTES_DEMO, { id: "u-admin", role: "admin", store: null }).map((c) => c.id)).toEqual([1, 2, 3]);
    expect(elegibles([{ ...CLIENTES_DEMO[0], archived_at: "2026-01-01" }], { id: "u-admin", role: "admin", store: null })).toEqual([]);
  });
});

describe("buscar", () => {
  it("con menos de dos letras no se pregunta ni se ofrece nada", () => {
    expect(seBusca("r")).toBe(false);
    expect(seBusca(" ri")).toBe(true);
    expect(coincidencias(CLIENTES_DEMO, "r")).toEqual([]);
  });
  it("casa por cuenta o por contacto, sin mayúsculas, ordenado por cuenta, y corta en el máximo", () => {
    expect(coincidencias(CLIENTES_DEMO, "ri").map((c) => c.account)).toEqual(["Rio Homes LLC", "Risse Builders", "Valley Flooring"]);
    expect(coincidencias(CLIENTES_DEMO, "SERNA").map((c) => c.id)).toEqual([1]);
    expect(coincidencias(CLIENTES_DEMO, "ll", 2)).toHaveLength(2);
  });
  it("el rótulo lleva cuenta, contacto y tienda; sin contacto, solo cuenta y tienda", () => {
    expect(rotulo(CLIENTES_DEMO[0])).toBe("Risse Builders · Carlos Serna · BRO");
    expect(rotulo(CLIENTES_DEMO[2])).toBe("Valley Flooring · MCA");
  });
});

describe("lo que rellena", () => {
  it("contacto como nombre, cuenta como empresa, teléfono en la forma única «(956) 703-3694» (D-850); el de la ficha de contactos manda", () => {
    expect(relleno(CLIENTES_DEMO[0])).toEqual({ full_name: "Carlos Serna", company: "Risse Builders", phone: "(956) 703-3694" });
    expect(relleno(CLIENTES_DEMO[1])).toEqual({ full_name: "Ana Pérez", company: "Rio Homes LLC", phone: "(956) 555-0101" });
  });
  it("sin contacto, el nombre queda vacío (no se inventa) y sin teléfono, vacío", () => {
    expect(relleno({ ...CLIENTES_DEMO[2], phone: null })).toEqual({ full_name: "", company: "Valley Flooring", phone: "" });
  });
  it("de la fila cruda: el primer teléfono con texto de los contactos (193)", () => {
    const c = clienteParaCotizar({ id: "7", store: "BRO", account: "X", contact_name: " ", phone: "1", contacts: [{ phones: ["", " "] }, { phones: ["9565550199"] }], rep_id: null, created_by: null, archived_at: null });
    expect(c).toMatchObject({ id: 7, contact_name: null, phone: "1", telefono_de_contacto: "9565550199", rep_id: null });
  });
});

describe("la pantalla", () => {
  const est = readFileSync(join(process.cwd(), "src/app/estimator/Estimador.tsx"), "utf8").split("\r\n").join("\n");
  it("pregunta a la base con las columnas de aquí, filtra con elegibles y rellena con relleno", () => {
    expect(est).toContain('.from("customers").select(COLUMNAS_PARA_COTIZAR)');
    expect(est).toContain("elegibles(");
    expect(est).toContain("setCliente({ ...relleno(c), customer_id: c.id })"); // D-874 (245): y el id del elegido
    expect(est).toContain("data-busca-cliente");
    expect(est).toContain("data-cliente-opcion");
  });
});

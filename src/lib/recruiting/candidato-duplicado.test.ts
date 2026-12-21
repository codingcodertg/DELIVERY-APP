import { describe, expect, it } from "vitest";
import { buscaDuplicado, digitosTel, patronNombre, patronTel } from "./candidato-duplicado";

const base = [
  { id: "itiel-1", name: "Tomas Prueba Inventado", phone: "(956) 555-0125" },
  { id: "vidal-1", name: "Lola Ejemplo", phone: "(956) 555-0126" },
  { id: "jose", name: "Pílar Prueba", phone: null },
];

describe("candidatos duplicados (se pregunta a la base antes de crear)", () => {
  it("el teléfono se compara por dígitos, en cualquier formato", () => {
    expect(digitosTel("+1 (956) 555-0125")).toBe("9565550125");
    expect(buscaDuplicado(base, { name: "Otro", phone: "956.555.0125" })?.id).toBe("itiel-1");
    expect(buscaDuplicado(base, { name: "Gael Ejemplo", phone: "9565550126" })?.id).toBe("vidal-1");
  });
  it("sin teléfono que coincida, por nombre normalizado (acentos y espacios)", () => {
    expect(buscaDuplicado(base, { name: "  pilar   prueba ", phone: "" })?.id).toBe("jose");
    expect(buscaDuplicado(base, { name: "TOMÁS PRUEBA INVENTADO", phone: "1112223333" })?.id).toBe("itiel-1");
  });
  it("persona nueva: nada", () => {
    expect(buscaDuplicado(base, { name: "Luis Prueba", phone: "(956) 555-0127" })).toBeNull();
  });
  it("patrones para la base", () => {
    expect(patronTel("(956) 555-0125")).toBe("%9%5%6%5%5%5%0%1%2%5%");
    expect(patronTel("123")).toBeNull();
    expect(patronNombre("50%_off")).toBe("50\\%\\_off");
    expect(patronNombre("ab")).toBeNull();
  });
});

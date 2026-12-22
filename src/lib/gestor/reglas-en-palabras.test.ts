import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { notaEnPalabras, REGLAS_EN_PALABRAS } from "./reglas-en-palabras";

describe("las reglas, en palabras", () => {
  it("cada regla que el validador puede incumplir tiene su texto en los dos idiomas", () => {
    const fuente = readFileSync(join(process.cwd(), "src/lib/route-engine/validador.ts"), "utf8");
    const claves = [...fuente.matchAll(/viola\(\d, "([a-z_]+)"/g)].map((m) => m[1]);
    expect(claves.length).toBeGreaterThan(12);
    for (const k of claves) { expect(REGLAS_EN_PALABRAS[k]?.en, k).toBeTruthy(); expect(REGLAS_EN_PALABRAS[k]?.es, k).toBeTruthy(); }
  });
  it("una nota guardada se lee, y lo que no es una clave no cambia", () => {
    expect(notaEnPalabras("#7034: orden_mayor_que_el_camion, sobre_capacidad", "en")).toBe("#7034: the order is bigger than the truck, the truck would go over its capacity");
    expect(notaEnPalabras("No se pudo guardar la ruta", "es")).toBe("No se pudo guardar la ruta");
    expect(notaEnPalabras(null, "es")).toBe("");
  });
});

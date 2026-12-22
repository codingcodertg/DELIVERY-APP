import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { entradaDelDia } from "./entrada";

/** Buscar a fondo tarda segundos: solo «Planificar el día», en el servidor. «Repartir entre varios» usa `entradaDelDia` en la pantalla. */
describe("buscar a fondo (motor-12) es solo de «Planificar el día»", () => {
  it("la entrada del día no lo lleva; el borrador lo pone", () => {
    const vacio = { ordenes: [], choferes: [], ajustesDeChofer: [], settings: {}, historia: null } as unknown as Parameters<typeof entradaDelDia>[0];
    expect(entradaDelDia(vacio).parametros.aFondo).toBeUndefined();
    expect(readFileSync("src/lib/route-plan/borrador.ts", "utf8")).toContain("dia.parametros = { ...dia.parametros, aFondo: true };");
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// FY553 (2026-12-09): el lector POR FILA de la recarga en tiempo real pedía solo COLUMNAS_DE_LA_LISTA, que deja fuera las
// opcionales (relay_step, route_fixed, return_*…). La fila leída reemplaza a la del estado, así que tras cualquier cambio
// la orden perdía su relay_step: sin pastilla de relevo y sin «Deshacer relevo» hasta recargar la página.
// Toda lectura de deliveries con las columnas de la lista tiene que pasar por leeConOpcionales con las opcionales.
describe("lecturas de deliveries con las columnas de la lista", () => {
  const src = readFileSync(join(__dirname, "data-provider.tsx"), "utf8");
  it("ninguna pide COLUMNAS_DE_LA_LISTA a pelo (sin las opcionales)", () => {
    expect(src).not.toMatch(/\.select\(COLUMNAS_DE_LA_LISTA(_SIN_CONTEO)?\)/);
    expect(src).not.toMatch(/pedir\(COLUMNAS_DE_LA_LISTA(_SIN_CONTEO)?\)/);
  });
  it("el lector por fila usa leeConOpcionales con COLUMNAS_OPCIONALES_DE_LA_LISTA", () => {
    const i = src.indexOf("lectoresPorFila");
    const tramo = src.slice(i, src.indexOf("order_events: async", i));
    expect(tramo).toContain("leeConOpcionales");
    expect(tramo).toContain("COLUMNAS_OPCIONALES_DE_LA_LISTA");
  });
});

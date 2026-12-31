import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Dueño, 2026-12-31: con los botones en la misma fila que el título, el número de la factura salía en vertical. */
const lee = (f: string) => readFileSync(join(process.cwd(), f), "utf8").replace(/\r\n/g, "\n");

describe("el encabezado de una orden abierta", () => {
  it("lleva los botones en su propia fila, en cualquier ancho; la orden nueva se queda como estaba", () => {
    expect(lee("src/components/OrderModal.tsx")).toContain('className={isNew ? "orden-cabecera" : "orden-cabecera orden-cabecera-abierta"}');
    const css = lee("src/app/globals.css");
    expect(css).toMatch(/\n\.orden-cabecera-abierta \{ flex-wrap: wrap;/);
    expect(css).toMatch(/\n\.orden-cabecera-abierta > div:first-child \{ flex: 1 1 calc\(100% - 56px\) !important; \}/);
  });
});

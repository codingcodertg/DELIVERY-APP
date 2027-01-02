import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Dueño, 2026-12-31: el número de la factura salía en vertical. Dueño, 2027-01-01: los botones gastaban un renglón cada uno. */
const lee = (f: string) => readFileSync(join(process.cwd(), f), "utf8").replace(/\r\n/g, "\n");

describe("el encabezado de una orden abierta", () => {
  it("son dos renglones: el número con «Acciones» y la ✕, y las pastillas con «Ver detalles»; la orden nueva se queda como estaba", () => {
    const ficha = lee("src/components/OrderModal.tsx");
    expect(ficha).toContain('className={isNew ? "orden-cabecera" : "orden-cabecera orden-cabecera-abierta"}');
    expect(ficha.split("setShowAllDetails((v) => !v)").length - 1).toBe(1);
    const css = lee("src/app/globals.css");
    expect(css).toContain("\n.orden-cabecera-abierta > div:first-child { display: contents; }");
    expect(css).toContain("\n.orden-cabecera-abierta > .ranura-de-acciones { order: 0;");
  });
});

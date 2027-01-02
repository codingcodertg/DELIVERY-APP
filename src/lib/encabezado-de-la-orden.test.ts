import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Dueño, 2026-12-31: con los botones en la misma fila que el título, el número de la factura salía en vertical. */
const lee = (f: string) => readFileSync(join(process.cwd(), f), "utf8").replace(/\r\n/g, "\n");

describe("el encabezado de una orden abierta", () => {
  it("son dos renglones: el número con «Acciones» y la ✕, y las pastillas con «Ver detalles»; la orden nueva se queda como estaba", () => {
    const ficha = lee("src/components/OrderModal.tsx");
    expect(ficha).toContain('className={isNew ? "orden-cabecera" : "orden-cabecera orden-cabecera-abierta"}');
    expect(ficha.split("setShowAllDetails((v) => !v)").length - 1).toBe(1);
    const css = lee("src/app/globals.css");
    expect(css).toMatch(/\n\.orden-cabecera-abierta > div:first-child \{ display: contents; \}/);
    expect(css).toMatch(/\n\.orden-cabecera-abierta > \.ranura-de-acciones \{ order: 0;/);
  });

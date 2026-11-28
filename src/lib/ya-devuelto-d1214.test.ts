import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const pagina = readFileSync(join(__dirname, "..", "app", "(app)", "routes", "page.tsx"), "utf8");

describe("D-1214 · ✓ Ya devuelto en el Gestor", () => {
  it("on-truck stops offer «Ya devuelto», which closes like the driver's «left at store»", () => {
    expect(pagina).toContain('data-accion-regreso="ya-devuelto"');
    expect(pagina).toContain('setStage(d.id, "ready", `${notaDejadaEnTienda(quien)} (marked by dispatcher)`, patchDejadaEnTienda(), EVENTO_DEJADO)');
  });
});

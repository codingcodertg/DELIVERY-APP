import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// El formulario nuevo manda los MISMOS avisos que la ficha de siempre, con la misma función (sin copiarla).
const src = readFileSync(join(__dirname, "..", "components", "FormularioNuevoBorrador.tsx"), "utf8");

describe("formulario nuevo: avisos al guardar", () => {
  it("usa avisosAlGuardarOrden vía pushNotifs, no avisos propios", () => {
    expect(src).toContain('import { avisosAlGuardarOrden } from "@/lib/avisos-al-guardar-orden";');
    expect(src).toContain("pushNotifs(avisosAlGuardarOrden({");
    expect(src).not.toMatch(/kind:\s*["']/);
  });
  it("avisa por cada SO creada y por la factura al salir del borrador (Pending Material o enviada)", () => {
    expect(src).toContain("for (const fila of filasSO) avisa(null, fila);");
    expect(src).toContain("avisa(madre, { ...madre, stage: PEND_MAT });");
    expect(src).toContain("avisa(madre, { ...madre, stage: etapa });");
  });
  it("al agendar la factura cuando llega el material, también avisa", () => {
    expect(src).toContain("void pushNotifs(avisosAlGuardarOrden({ antes: factura, despues,");
  });
});

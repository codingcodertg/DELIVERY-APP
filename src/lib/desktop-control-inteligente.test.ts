import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const m = require("../../desktop/control-inteligente.js") as any;
const reg = (v: string) => `\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy\r\n    VerifiedAndReputablePolicyState    REG_DWORD    ${v}\r\n`;

describe("desktop: Smart App Control", () => {
  it("va en el paquete", () => {
    expect(JSON.parse(readFileSync("desktop/package.json", "utf8")).build.files).toContain("control-inteligente.js");
  });
  it("lee el estado de reg query", () => {
    expect(m.estadoDesdeReg(reg("0x1"))).toBe("activo");
    expect(m.estadoDesdeReg(reg("0x0"))).toBe("apagado");
    expect(m.estadoDesdeReg(reg("0x2"))).toBe("evaluacion");
    expect(m.estadoDesdeReg("ERROR: no se encontró")).toBe("desconocido");
    expect(m.estadoDesdeReg(null)).toBe("desconocido");
  });
  it("solo activo o evaluación pueden bloquear", () => {
    expect(m.puedeBloquear("activo")).toBe(true);
    expect(m.puedeBloquear("evaluacion")).toBe(true);
    expect(m.puedeBloquear("apagado")).toBe(false);
    expect(m.puedeBloquear("desconocido")).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { escalaParaUnaHoja } from "./hoja-en-una-pagina";
describe("hoja de merma en una sola página", () => {
  it("no toca la hoja que ya cabe", () => { expect(escalaParaUnaHoja(500)).toBe(1); expect(escalaParaUnaHoja(700)).toBe(1); });
  it("encoge lo justo la que no cabe", () => { const z = escalaParaUnaHoja(900); expect(z).toBeLessThan(1); expect(900 * z).toBeLessThanOrEqual(700); });
  it("nunca baja de 40 %", () => { expect(escalaParaUnaHoja(10000)).toBe(0.4); });
});

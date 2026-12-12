import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

type Caja = { x: number; y: number; width: number; height: number };
const require = createRequire(import.meta.url);
const { tamanoDeHija } = require("../../desktop/ventana-hija.js") as {
  tamanoDeHija: (p: { recordado?: Partial<Caja> | null; area: Caja }) => Caja;
};

const AREA = { x: 0, y: 0, width: 1920, height: 1040 };

describe("desktop: tamaño de las ventanas abiertas desde el hub (grabadora)", () => {
  it("sin tamaño recordado ocupa toda el área de trabajo, no 800×600", () => {
    expect(tamanoDeHija({ recordado: null, area: AREA })).toEqual(AREA);
    expect(tamanoDeHija({ recordado: { width: Number.NaN, height: 5 }, area: AREA })).toEqual(AREA);
  });
  it("un tamaño recordado chico (la ventana de antes) no se repite", () => {
    expect(tamanoDeHija({ recordado: { x: 10, y: 10, width: 800, height: 300 }, area: AREA })).toEqual(AREA);
  });
  it("usa el tamaño recordado si cabe; si no cabe la posición, centra", () => {
    expect(tamanoDeHija({ recordado: { x: 100, y: 50, width: 1400, height: 900 }, area: AREA })).toEqual({ x: 100, y: 50, width: 1400, height: 900 });
    expect(tamanoDeHija({ recordado: { x: 3000, y: 50, width: 1400, height: 900 }, area: AREA })).toEqual({ x: 260, y: 70, width: 1400, height: 900 });
  });
  it("nunca más grande que la pantalla (segundo monitor más chico)", () => {
    const chica = { x: 1920, y: 0, width: 1366, height: 728 };
    expect(tamanoDeHija({ recordado: { x: 0, y: 0, width: 1900, height: 1000 }, area: chica })).toEqual(chica);
  });
  it("main.js lo usa y el instalador lleva el fichero", () => {
    expect(readFileSync("desktop/main.js", "utf8")).toContain("overrideBrowserWindowOptions");
    expect(JSON.parse(readFileSync("desktop/package.json", "utf8")).build.files).toContain("ventana-hija.js");
  });
});

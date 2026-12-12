import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const m = require("../../desktop/intentos-actualizacion.js") as any;
const H = 60 * 60 * 1000;

describe("desktop: una actualización que no se instala no hace bucle", () => {
  it("si la versión subió, el intento salió bien y se limpia", () => {
    const e = m.registraIntento(null, "1.6.7");
    const r = m.alArrancar(e, "1.6.7", 0);
    expect(r.fallo).toBe(false);
    expect(r.estado.version).toBeNull();
  });
  it("misma versión tras un intento = fallo; al segundo, pausa de 24 h", () => {
    let e = m.registraIntento(null, "1.6.7");
    let r = m.alArrancar(e, "1.6.6", 0);
    expect(r).toMatchObject({ fallo: true, pausada: false });
    expect(m.puedeInstalar(r.estado, "1.6.7", 0)).toBe(true);
    e = m.registraIntento(r.estado, "1.6.7");
    r = m.alArrancar(e, "1.6.6", 1000);
    expect(r).toMatchObject({ fallo: true, pausada: true });
    expect(m.puedeInstalar(r.estado, "1.6.7", 2000)).toBe(false);
    // un arranque más sin intento no cuenta como otro fallo
    expect(m.alArrancar(r.estado, "1.6.6", 3000).fallo).toBe(false);
    // pasado el día, un intento más
    expect(m.puedeInstalar(r.estado, "1.6.7", 1000 + 24 * H + 1)).toBe(true);
    // y una versión nueva no hereda la pausa
    expect(m.puedeInstalar(r.estado, "1.6.8", 2000)).toBe(true);
    expect(m.registraIntento(r.estado, "1.6.8")).toMatchObject({ version: "1.6.8", fallos: 0, enCurso: true });
  });
  it("estado roto o vacío no rompe", () => {
    expect(m.alArrancar("basura", "1.6.6", 0).fallo).toBe(false);
    expect(m.puedeInstalar(undefined, "1.6.7", 0)).toBe(true);
  });
  it("main.js apunta el intento antes de instalar y respeta la pausa", () => {
    const main = readFileSync("desktop/main.js", "utf8");
    expect(main).toContain("apuntaIntento(version)");
    expect(main).toContain("autoUpdater.autoInstallOnAppQuit = false");
    expect(JSON.parse(readFileSync("desktop/package.json", "utf8")).build.files).toContain("intentos-actualizacion.js");
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sesionesComoFichajes } from "./remoto-en-hoja";

const leer = (p: string) => readFileSync(join(__dirname, "../../components/timetracker", p), "utf8");

describe("D-1217 · remotos en la hoja y fotos del día", () => {
  it("cada sesión es un tramo sin comida, en orden; la abierta queda abierta", () => {
    const f = sesionesComoFichajes("u", [
      { id: "b", startMs: Date.UTC(2026, 10, 24, 18), endMs: null },
      { id: "a", startMs: Date.UTC(2026, 10, 24, 14), endMs: Date.UTC(2026, 10, 24, 16) },
      { id: "x", startMs: null, endMs: null },
    ]);
    expect(f.map((e) => e.id)).toEqual(["tt:a", "tt:b"]);
    expect(f[0]).toMatchObject({ employee_id: "u", lunch_minutes: 0, status: "closed", clock_out_at: "2026-11-24T16:00:00.000Z" });
    expect(f[1]).toMatchObject({ status: "open", clock_out_at: null });
  });
  it("el remoto se pinta con la misma HojaSemanal, y clic en un día abre sus fotos o capturas", () => {
    const p = leer("PayrollTimesheets.tsx");
    expect(p).toMatch(/data-hoja-remoto><HojaSemanal bloques=\{hojaDelRemoto\(e\.id\)\}/);
    expect(p).toMatch(/alAbrirDia=\{abreDia\}/);
    expect(p).toMatch(/<CapturasDeSesion /);
    expect(p).toMatch(/<BitacoraDelDia key=\{x\} entryId=\{x\} abierta \/>/);
    expect(leer("HojaSemanal.tsx")).toMatch(/onFila=\{alAbrirDia \?/);
  });
});

describe("D-1220 · hoja del remoto", () => {
  const t = (h: number, m = 0) => Date.UTC(2026, 10, 23, h, m);
  it("las de 0 minutos no salen y las pegadas (< 1 min) son una, con los dos ids", () => {
    const f = sesionesComoFichajes("u", [
      { id: "a", startMs: t(14), endMs: t(20, 2) },
      { id: "b", startMs: t(20, 2), endMs: t(22, 48) },
      { id: "c", startMs: t(26, 45), endMs: t(26, 45) },
      { id: "d", startMs: t(26, 45), endMs: t(30, 28) },
    ]);
    expect(f.map((e) => e.id)).toEqual(["tt:a+b", "tt:d"]);
    expect(f[0].clock_out_at).toBe(new Date(t(22, 48)).toISOString());
  });
  it("la hoja del remoto tiene sus propias columnas y no las de comida", () => {
    const h = leer("HojaSemanal.tsx");
    // 439: las del remoto pueden llevar además la de handoff.
    expect(h).toMatch(/columnas=\{b\.remoto \? columnasDelRemoto\(b\.id\) : COLUMNAS\}/);
    expect(h).toMatch(/!handoffDe \? COLUMNAS_REMOTO : \[\.\.\.COLUMNAS_REMOTO/);
    expect(h).toMatch(/en: "Clock in → Clock out"/);
    expect(leer("PayrollTimesheets.tsx")).toMatch(/dias, remoto: true \}/);
  });
});

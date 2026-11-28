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

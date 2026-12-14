import { describe, expect, it } from "vitest";
import { sesionesComoFichajes } from "./remoto-en-hoja";
import { entryMinutes } from "@/lib/clockin/payroll";
import { turnosPorDia } from "@/lib/clockin/turnos-por-dia";
import { hojaDeLaSemana } from "@/lib/clockin/hoja-semanal";

// Mié 9 dic 2026 (Texas = UTC-6): 03:24→08:13 con 1 s pagado (la compu se suspendió) y 08:13→09:31 con 4696 s.
const c = (h: number, m: number) => Date.UTC(2026, 11, 9, h + 6, m);
const semana = ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"];

describe("hoja del remoto: lo pagado es durationSeconds, no fin − inicio", () => {
  it("la fila de 1 s no estira el bloque: sale 8:13 → 9:31 con 1:18", () => {
    const f = sesionesComoFichajes("u", [
      { id: "a", startMs: c(3, 24), endMs: c(8, 13), durationSeconds: 1 },
      { id: "b", startMs: c(8, 13), endMs: c(9, 31), durationSeconds: 4696 },
    ]);
    expect(f).toHaveLength(1);
    expect(f[0].id).toBe("tt:b");
    expect(f[0].clock_in_at).toBe(new Date(c(8, 13)).toISOString());
    expect(Math.round(entryMinutes(f[0]))).toBe(78);
    const dias = turnosPorDia(f);
    expect(Math.round(hojaDeLaSemana(dias, semana, 2400).total)).toBe(78);
  });
  it("con descansos dentro (pagado ≥ mitad) se conserva el intervalo y la duración es lo pagado", () => {
    const f = sesionesComoFichajes("u", [{ id: "a", startMs: c(8, 0), endMs: c(12, 0), durationSeconds: 3 * 3600 }]);
    expect(f[0].clock_in_at).toBe(new Date(c(8, 0)).toISOString());
    expect(entryMinutes(f[0])).toBe(180);
  });
  it("dos pegadas suman sus pagados", () => {
    const f = sesionesComoFichajes("u", [
      { id: "a", startMs: c(8, 0), endMs: c(9, 0), durationSeconds: 3000 },
      { id: "b", startMs: c(9, 0), endMs: c(10, 0), durationSeconds: 3600 },
    ]);
    expect(f.map((e) => e.id)).toEqual(["tt:a+b"]);
    expect(entryMinutes(f[0])).toBe(110);
  });
});

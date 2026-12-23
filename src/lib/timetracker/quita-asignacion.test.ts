import { describe, expect, it } from "vitest";
import { BaseFalsa } from "@/test-stubs/base-falsa";
import { AsignacionConHoras, compruebaSinPagar, quitaAsignacion } from "./quita-asignacion";

// Quitar una asignación con horas sin pagar las dejaba en $0 (revisión del 2026-12-22, punto 3).
type Cliente = Parameters<typeof quitaAsignacion>[0];
function monta(sesiones: Record<string, unknown>[]) {
  const b = new BaseFalsa();
  b.tablas.assignments = [{ id: "a1" }];
  b.tablas.sessions = sesiones;
  return b;
}
const quita = (b: BaseFalsa) => quitaAsignacion(b.cliente() as Cliente, "a1");

describe("quitaAsignacion", () => {
  it("con 20 h sin pagar no se quita, y dice cuántas son", async () => {
    const b = monta([{ assignment_id: "a1", payroll_id: null, duration_seconds: 12 * 3600 }, { assignment_id: "a1", payroll_id: null, duration_seconds: 8 * 3600 }]);
    await expect(quita(b)).rejects.toMatchObject({ horas: 20 });
    expect(b.t("assignments")).toHaveLength(1);
  });
  it("con un cronómetro corriendo tampoco, aunque todavía marque 0", async () => {
    const b = monta([{ assignment_id: "a1", payroll_id: null, duration_seconds: 0, is_live: true }]);
    await expect(quita(b)).rejects.toBeInstanceOf(AsignacionConHoras);
  });
  it("si todo está pagado, se quita; las horas de otra asignación no cuentan", async () => {
    const b = monta([{ assignment_id: "a1", payroll_id: "p", duration_seconds: 3600 }, { assignment_id: "a2", payroll_id: null, duration_seconds: 3600 }]);
    await quita(b);
    expect(b.t("assignments")).toHaveLength(0);
  });
  it("si no se pueden leer las horas, no se quita", async () => {
    const b = monta([]);
    b.fallos["sessions:select"] = "timeout";
    await expect(quita(b)).rejects.toMatchObject({ message: "timeout" });
    expect(b.t("assignments")).toHaveLength(1);
  });
  it("el demo usa la misma regla", () => {
    expect(() => compruebaSinPagar([{ durationSeconds: 60, isLive: false }])).toThrow(AsignacionConHoras);
    expect(() => compruebaSinPagar([])).not.toThrow();
  });
});

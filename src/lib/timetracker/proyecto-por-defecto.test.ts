import { describe, it, expect } from "vitest";
import { proyectoPorDefecto, totalesPorProyecto } from "./proyecto-por-defecto";

describe("proyectoPorDefecto", () => {
  it("sin proyectos se arranca sin proyecto", () => {
    expect(proyectoPorDefecto({ asignaciones: [], ultimoUsado: "x", sesiones: [] })).toBeNull();
  });
  it("con uno solo, ese", () => {
    expect(proyectoPorDefecto({ asignaciones: ["a"], ultimoUsado: null, sesiones: [] })).toBe("a");
  });
  it("con varios, el último usado si sigue asignado", () => {
    expect(proyectoPorDefecto({ asignaciones: ["a", "b"], ultimoUsado: "b", sesiones: [{ assignmentId: "a", startMs: 9 }] })).toBe("b");
  });
  it("si el último usado ya no está, la sesión más reciente con proyecto", () => {
    expect(proyectoPorDefecto({ asignaciones: ["a", "b"], ultimoUsado: "z", sesiones: [
      { assignmentId: "a", startMs: 1 }, { assignmentId: null, startMs: 50 }, { assignmentId: "b", startMs: 5 }, { assignmentId: "z", startMs: 99 },
    ] })).toBe("b");
  });
  it("con varios y nada que usar, hay que elegir", () => {
    expect(proyectoPorDefecto({ asignaciones: ["a", "b"], ultimoUsado: null, sesiones: [{ assignmentId: null, startMs: 3 }] })).toBe("elegir");
  });
});

describe("totalesPorProyecto", () => {
  it("las horas sin proyecto cuentan en el total y en su propia línea", () => {
    const r = totalesPorProyecto([
      { assignmentId: "a", date: "2026-12-01", durationSeconds: 3600 },
      { assignmentId: null, date: "2026-12-01", durationSeconds: 7200 },
      { assignmentId: "b", date: "2026-11-01", durationSeconds: 999 },
    ], (s) => s.date === "2026-12-01");
    expect(r.total).toBe(10800);
    expect(r.sinProyecto).toBe(7200);
    expect(r.porProyecto.get("a")).toBe(3600);
    expect(r.porProyecto.has("b")).toBe(false);
  });
});

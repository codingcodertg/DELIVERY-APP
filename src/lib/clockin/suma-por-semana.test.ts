import { describe, expect, it } from "vitest";
import { presencialPorSemana, sumaPorSemana } from "./suma-por-semana";
import type { PayEntry } from "./payroll";

// Varias semanas a la vez (revisión del 2026-12-22, punto 8a): el límite de 40 h es de cada semana de pago, no del rango.
const T = (dia: string, h: number) => new Date(Date.parse(`${dia}T00:00:00-06:00`) + h * 3600_000).toISOString();
const dias = (lista: string[], horas: number): PayEntry[] => lista.map((d) => ({ id: d, employee_id: "ana", clock_in_at: T(d, 8), clock_out_at: T(d, 8 + horas), lunch_minutes: 0 }));
// Dos semanas de pago: del 4 al 10 y del 11 al 17 de diciembre de 2026.
const S1 = ["2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"];
const S2 = ["2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"];
const tarifa = { hourlyRate: 12, otMultiplier: 1.5, otWeeklyHours: 40 };

describe("sumaPorSemana", () => {
  it("dos semanas de 35 h son 70 h regulares y 0 extra", () => {
    expect(sumaPorSemana([...dias(S1, 7), ...dias(S2, 7)], 2)).toMatchObject({ totalMin: 70 * 60, regularMin: 70 * 60, otMin: 0 });
    expect(presencialPorSemana([...dias(S1, 7), ...dias(S2, 7)], tarifa, 2).gross).toBe(840);
  });
  it("45 h y 30 h son 5 h extra, aunque el promedio no llegue a 40", () => {
    expect(sumaPorSemana([...dias(S1, 9), ...dias(S2, 6)], 2)).toMatchObject({ totalMin: 75 * 60, regularMin: 70 * 60, otMin: 5 * 60 });
    expect(presencialPorSemana([...dias(S1, 9), ...dias(S2, 6)], tarifa, 2).gross).toBe(70 * 12 + 5 * 18);
  });
  it("con una sola semana es la suma de siempre, y los turnos sin salida se cuentan", () => {
    const abierto = { ...dias(["2026-12-11"], 7)[0], clock_out_at: null };
    expect(sumaPorSemana([...dias(S1, 9), abierto], 1)).toMatchObject({ otMin: 5 * 60, openCount: 1 });
    expect(presencialPorSemana([...dias(S1, 9), abierto], tarifa, 2).openCount).toBe(1);
  });
});

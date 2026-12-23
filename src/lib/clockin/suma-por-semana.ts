// Los totales de presencial cuando se miran VARIAS semanas de pago a la vez (revisión de nómina del 2026-12-22): el límite de
// horas extra es de cada semana, así que se suma semana por semana y después se juntan. La cuenta de cada semana es la de
// siempre (`summarize`, `presencialDeFichajes`); con una sola semana el resultado es exactamente ese.

import { summarize, type PayEntry, type PaySummary } from "./payroll";
import { diaDeTexas } from "./turnos-por-dia";
import { inicioDeSemanaDePago } from "@/lib/timetracker/rango-de-nomina";
import { presencialDeFichajes, round2, type TarifaPorHora } from "@/lib/timetracker/talon-de-pago";

/** Los fichajes de cada semana de pago (de viernes a jueves, por el día de entrada en Texas). */
function porSemana(entries: PayEntry[], semanas: number): PayEntry[][] {
  if (semanas <= 1) return [entries];
  const m = new Map<string, PayEntry[]>();
  for (const e of entries) {
    const s = inicioDeSemanaDePago(diaDeTexas(e.clock_in_at));
    m.set(s, [...(m.get(s) ?? []), e]);
  }
  return [...m.values()];
}

export function sumaPorSemana(entries: PayEntry[], semanas: number): PaySummary {
  return porSemana(entries, semanas).map((e) => summarize(e)).reduce(
    (a, s) => ({
      totalMin: a.totalMin + s.totalMin, regularMin: a.regularMin + s.regularMin, otMin: a.otMin + s.otMin,
      openCount: a.openCount + s.openCount, lunchMin: a.lunchMin + s.lunchMin,
    }),
    { totalMin: 0, regularMin: 0, otMin: 0, openCount: 0, lunchMin: 0 },
  );
}

/** Lo que saldría de pago por esas semanas, con la tarifa y el límite de la persona. */
export function presencialPorSemana(entries: PayEntry[], tarifa: TarifaPorHora, semanas: number): { gross: number; openCount: number } {
  const pagos = porSemana(entries, semanas).map((e) => presencialDeFichajes(e, tarifa));
  return { gross: round2(pagos.reduce((n, p) => n + p.gross, 0)), openCount: pagos.reduce((n, p) => n + p.openCount, 0) };
}

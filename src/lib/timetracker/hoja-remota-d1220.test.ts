import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { PrefsProvider } from "@/lib/prefs";
import { HojaSemanal } from "@/components/timetracker/HojaSemanal";
import { sesionesComoFichajes } from "@/lib/timetracker/remoto-en-hoja";
import { turnosPorDia } from "@/lib/clockin/turnos-por-dia";
import { hojaDeLaSemana } from "@/lib/clockin/hoja-semanal";
import { OT_WEEKLY_MIN } from "@/lib/clockin/payroll";

// Sábado 21 nov del dueño (hora de Texas = UTC-6): seis entradas → salidas.
const c = (h: number, m: number) => Date.UTC(2026, 10, 21, h + 6, m);
const ses = [[7, 54, 9, 58], [10, 12, 11, 59], [12, 23, 13, 53], [14, 5, 14, 56], [15, 3, 17, 16], [20, 22, 23, 6]]
  .map(([a, b, d, e], i) => ({ id: `s${i}`, startMs: c(a, b), endMs: c(d, e) }));
const semana = ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"];

describe("D-1220 · la hoja del remoto se pinta con sus entradas", () => {
  it("una pastilla por entrada → salida, sin columnas de comida", () => {
    const dias = turnosPorDia(sesionesComoFichajes("u", ses));
    const html = (renderToStaticMarkup(createElement(PrefsProvider, null, createElement(HojaSemanal, { bloques: [{ id: "u", nombre: "ANDRES UGARTE", semana, hoja: hojaDeLaSemana(dias, semana, OT_WEEKLY_MIN), dias, remoto: true }] })))).replace(/[  ]/g, " ");
    expect((html.match(/tt-hoja-pastilla"/g) ?? []).length).toBe(6);
    // La hora exacta depende del ICU de la máquina (CI la escribe distinto): se mira la forma «h:mm … → h:mm …».
    expect(html).toMatch(/\d{1,2}:22\W{0,3}[AP]M → \d{1,2}:06\W{0,3}[AP]M/);
    expect(html).toContain("Clock in → Clock out");
    expect(html).toContain("View photos");
    expect(html).not.toMatch(/Lunch/i);
  });
});

import { describe, expect, it } from "vitest";
import { desgloseDelChofer } from "./puntaje-de-choferes";
import type { UsoDeChofer } from "./uso-de-la-app";
import type { DiaDeChofer } from "./kpi-de-choferes";

const uso = (p: Partial<UsoDeChofer>): UsoDeChofer => ({ chofer: "Julio", choferId: "u1", asignadas: 217, porEl: 197, porOtro: 15, sinDato: 5, enTiempoReal: 121, porGps: 100, porLlegue: 21, tarde: 1, sinVerificar: 0, lejos: 75, direccionMala: 0, enDiaLibre: 0, usoPct: 91, precisionPct: 61, ...p });
const dia = (esp: number | null, real: number | null, ef: number | null) => ({ esperadosMin: esp, realesMin: real, eficiencia: ef }) as DiaDeChofer;

describe("desgloseDelChofer: el único cálculo del puntaje", () => {
  it("el «marcadas por él» de Uso ES el denominador de Precisión (217 / 197 / 121, no 122)", () => {
    const d = desgloseDelChofer({ eficiencia: 0.95, diasConEficiencia: 2, diasConParadas: 3, detalle: [dia(100, 105, 0.95), dia(90, 95, 0.95)] }, uso({}));
    expect(d.marcadasPorEl).toBe(197);
    expect(d.asignadas).toBe(217);
    expect(d.enTiempoReal).toBe(121);
    expect(d.puntaje).toBe(Math.round((91 + 61) * 0.95));
    expect(d.cuenta).toBe(`(91 + 61) × 0.95 = ${d.puntaje}`);
    expect(d.esperadosMin).toBe(190);
    expect(d.realesMin).toBe(200);
  });
  it("sin Efficiency: × 1 y lo marca", () => {
    const d = desgloseDelChofer(undefined, uso({ usoPct: 100, precisionPct: 0 }));
    expect(d.sinEficiencia).toBe(true);
    expect(d.puntaje).toBe(100);
    expect(d.nivel?.en).toMatch(/Yellow/);
  });
  it("Efficiency nunca multiplica por más de 1", () => {
    const d = desgloseDelChofer({ eficiencia: 1.7, diasConEficiencia: 1, diasConParadas: 1, detalle: [] }, uso({ usoPct: 100, precisionPct: 100 }));
    expect(d.factor).toBe(1);
    expect(d.puntaje).toBe(200);
  });
});

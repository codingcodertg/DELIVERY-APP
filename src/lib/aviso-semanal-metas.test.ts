import { describe, expect, it } from "vitest";
import { KIND_METAS_DE_LA_SEMANA, lineaDeUso, planAvisoSemanal, semanaDelAviso, type PersonaDelAviso } from "@/lib/aviso-semanal-metas";
import { trabajosDeLaHora } from "@/lib/avisos-diarios";
import type { IdMetrica } from "@/lib/kpi-metas";
import type { UsoDeChofer } from "@/lib/uso-de-la-app";

const uso = (p: Partial<UsoDeChofer>): UsoDeChofer => ({ chofer: "Juan Perez", choferId: "u-juan", asignadas: 20, porEl: 17, porOtro: 2, sinDato: 1, enTiempoReal: 14, porGps: 10, porLlegue: 4, tarde: 2, sinVerificar: 1, lejos: 0, direccionMala: 0, enDiaLibre: 0, usoPct: 85, precisionPct: 70, ...p });
const serie = (pares: [string, number | null][]) => new Map(pares);

describe("aviso semanal de metas (lunes 8 AM de Texas)", () => {
  it("se programa el lunes a las 8 (9 y 10 solo reintentan) y no otro día", () => {
    expect(trabajosDeLaHora(8, "Mon")).toEqual(["metas_semana"]);
    expect(trabajosDeLaHora(9, "Mon")).toEqual(["sin_fecha", "metas_semana"]);
    expect(trabajosDeLaHora(10, "Mon")).toEqual(["metas_semana"]);
    expect(trabajosDeLaHora(11, "Mon")).toEqual([]);
    expect(trabajosDeLaHora(7, "Mon")).toEqual([]);
    expect(trabajosDeLaHora(8, "Tue")).toEqual([]);
    expect(trabajosDeLaHora(8)).toEqual([]);
  });

  it("cuenta la última semana CERRADA (domingo a sábado)", () => {
    expect(semanaDelAviso("2026-12-14")).toBe("2026-12-06"); // lunes → la semana del 6 al 12
    expect(semanaDelAviso("2026-12-13")).toBe("2026-12-06"); // domingo → la que acaba de cerrar
  });

  it("línea de uso: los dos % y el total; nada sin órdenes asignadas", () => {
    expect(lineaDeUso(uso({}), "es")).toBe("Uso de la app: 85% (20 asignadas) · Precisión de la app: 70% (de 17 que marcaste). Meta: 90%. Puntaje: 155 🐎 Verde · 45 h/sem.");
    expect(lineaDeUso(uso({}), "en")).toBe("App use: 85% (20 assigned) · App accuracy: 70% (of 17 you marked). Goal: 90%. Score: 155 🐎 Green · 45 h/wk.");
    expect(lineaDeUso(uso({ asignadas: 0 }), "es")).toBe("");
    expect(lineaDeUso(undefined, "es")).toBe("");
  });

  it("chofer: su resumen + uso/precisión; almacén sin uso; sin datos, nada; métricas de gerencia fuera", () => {
    const hoy = "2026-12-14";
    const ch: PersonaDelAviso = { id: "c1", full_name: "Juan Perez", area: "driver" };
    const al: PersonaDelAviso = { id: "a1", full_name: "Ana Ruiz", area: "warehouse" };
    const vacio: PersonaDelAviso = { id: "v1", full_name: "Sin Datos", area: "driver" };
    const seriesCh = new Map<IdMetrica, Map<string, number | null>>([
      ["ch_paradas", serie([["2026-11-15", 40], ["2026-11-22", 42], ["2026-11-29", 41], ["2026-11-30", null], ["2026-12-06", 60]])],
      ["ch_marcas_tarde", serie([["2026-12-06", 50]])],
    ]);
    const seriesAl = new Map<IdMetrica, Map<string, number | null>>([["al_listas", serie([["2026-12-06", 12]])]]);
    const seeds = planAvisoSemanal({
      personas: [ch, al, vacio], aMano: new Map(), hoy,
      seriesDe: (p) => (p.id === "c1" ? seriesCh : p.id === "a1" ? seriesAl : new Map()),
      usoDe: (p) => (p.id === "c1" ? uso({}) : undefined),
    });
    expect(seeds.map((s) => s.user_id)).toEqual(["c1", "a1"]);
    expect(seeds.every((s) => s.kind === KIND_METAS_DE_LA_SEMANA && s.delivery_id === null)).toBe(true);
    const c = seeds[0];
    expect(c.message_es).toContain("Tu semana, Juan");
    expect(c.message_es).toContain("Uso de la app: 85%");
    expect(c.message_es).toContain("Precisión de la app: 70%");
    expect(c.message).toContain("App accuracy: 70%");
    expect(c.message_es).not.toContain("Marcas tardías");
    expect(seeds[1].message_es).not.toContain("Uso de la app");
    expect(seeds[1].message_es).toContain("Tu semana, Ana");
  });

  it("un chofer con órdenes pero sin cifras de metas igual recibe su uso", () => {
    const seeds = planAvisoSemanal({
      personas: [{ id: "c2", full_name: "Luis", area: "driver" }], aMano: new Map(), hoy: "2026-12-14",
      seriesDe: () => new Map(), usoDe: () => uso({ chofer: "Luis", usoPct: 100, precisionPct: null }),
    });
    expect(seeds).toHaveLength(1);
    expect(seeds[0].message_es).toContain("Precisión de la app: —");
  });
});

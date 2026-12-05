import { describe, expect, it } from "vitest";
import { domingoDeLaSemana, metaCalculada, metrica, resumenDeMetrica, semanasHasta, seriesDeAlmacen, conteoDeLogros, type Serie } from "./kpi-metas";
import { textoDelAvisoSemanal } from "./kpi-metas-aviso";

const serie = (pares: [string, number | null][]): Serie => new Map(pares);
// Semanas (domingos): 2026-10-25, 11-01, 11-08, 11-15, 11-22, 11-29; hoy sábado 12-05 cae en la de 11-29.
describe("semanas", () => {
  it("domingo a sábado", () => {
    expect(domingoDeLaSemana("2026-12-05")).toBe("2026-11-29");
    expect(domingoDeLaSemana("2026-11-29")).toBe("2026-11-29");
    expect(semanasHasta("2026-12-05", 3)).toEqual(["2026-11-15", "2026-11-22", "2026-11-29"]);
  });
});

describe("meta = promedio de 4 semanas +10 %", () => {
  const s = serie([["2026-11-01", 10], ["2026-11-08", 12], ["2026-11-15", 8], ["2026-11-22", 10]]);
  it("más es mejor: ×1.1", () => expect(metaCalculada(metrica("ch_paradas"), s, "2026-11-29")).toBe(11));
  it("menos es mejor: ×0.9", () => expect(metaCalculada(metrica("ch_min_parada"), s, "2026-11-29")).toBe(9));
  it("los % no pasan de 100", () => expect(metaCalculada(metrica("ch_a_tiempo"), serie([["2026-11-01", 98], ["2026-11-08", 96], ["2026-11-15", 99], ["2026-11-22", 97]]), "2026-11-29")).toBe(100));
  it("menos de 4 semanas con dato: sin meta", () => expect(metaCalculada(metrica("ch_paradas"), serie([["2026-11-22", 10], ["2026-11-15", 9]]), "2026-11-29")).toBeNull());
  it("salta semanas sin dato dentro de las 8", () => expect(metaCalculada(metrica("ch_paradas"), serie([["2026-10-25", 10], ["2026-11-01", 10], ["2026-11-08", null], ["2026-11-15", 10], ["2026-11-22", 10]]), "2026-11-29")).toBe(11));
  it("solo dato: sin meta", () => expect(metaCalculada(metrica("ch_millas"), s, "2026-11-29")).toBeNull());
  it("base 0 en «menos es mejor»: meta 0", () => expect(metaCalculada(metrica("ch_fallidas"), serie([["2026-11-01", 0], ["2026-11-08", 0], ["2026-11-15", 0], ["2026-11-22", 0]]), "2026-11-29")).toBe(0));
});

describe("resumen", () => {
  const larga = serie([["2026-10-04", 10], ["2026-10-11", 10], ["2026-10-18", 10], ["2026-10-25", 10], ["2026-11-01", 12], ["2026-11-08", 13], ["2026-11-15", 14], ["2026-11-22", 15], ["2026-11-29", 6]]);
  it("racha de semanas cerradas, mejor semana y volumen en curso como avance", () => {
    const r = resumenDeMetrica(metrica("ch_paradas"), larga, "2026-11-29", "2026-12-03");
    expect(r.cerrada).toBe(false);
    expect(r.racha).toBe(4); // 11-01 (12 ≥ 11), 11-08, 11-15, 11-22; 10-25 sin base
    expect(r.mejor).toBe(15);
    expect(r.mejorSemana).toBe("2026-11-22");
    expect(r.logrado).toBeNull(); // volumen en curso: no es falla
    expect(r.avance).toBeGreaterThan(0);
  });
  it("la meta a mano manda", () => {
    const r = resumenDeMetrica(metrica("ch_paradas"), larga, "2026-11-22", "2026-12-03", 20);
    expect(r.meta).toBe(20); expect(r.metaAMano).toBe(true); expect(r.logrado).toBe(false);
  });
  it("sin base", () => {
    const r = resumenDeMetrica(metrica("ch_a_tiempo"), serie([["2026-11-29", 90]]), "2026-11-29", "2026-12-03");
    expect(r.sinBase).toBe(true); expect(r.racha).toBe(0);
  });
  it("conteo y aviso", () => {
    const rs = [resumenDeMetrica(metrica("ch_paradas"), larga, "2026-11-22", "2026-12-03")];
    expect(conteoDeLogros(rs)).toEqual({ logradas: 1, conMeta: 1 });
    expect(textoDelAvisoSemanal("Diego Driver", rs, "es").cuerpo).toContain("Lograste 1 de 1");
    expect(textoDelAvisoSemanal("Diego Driver", rs, "en").titulo).toBe("🎯 Your week, Diego");
  });
});

describe("almacén", () => {
  const dia = (s: string) => s.slice(0, 10);
  it("cuenta por quien marcó la última «lista»", () => {
    const ev = [
      { delivery_id: "a", kind: "fulfilling", created_by: "w1", created_at: "2026-12-01T15:30:00Z" },
      { delivery_id: "a", kind: "ready", created_by: "w2", created_at: "2026-12-01T16:00:00Z" },
      { delivery_id: "a", kind: "ready", created_by: "w1", created_at: "2026-12-01T17:00:00Z" },
      { delivery_id: "a", kind: "picked_up", created_by: "d", created_at: "2026-12-01T18:00:00Z" },
      { delivery_id: "b", kind: "ready", created_by: "w1", created_at: "2026-12-02T19:00:00Z" },
      { delivery_id: "b", kind: "picked_up", created_by: "d", created_at: "2026-12-02T18:00:00Z" },
    ];
    const s = seriesDeAlmacen(ev, [{ id: "a", approved_at: "2026-12-01T15:00:00Z", pallets: 2 }, { id: "b", approved_at: null, pallets: 1.5 }], dia);
    const w1 = s.get("w1")!;
    expect(w1.get("al_listas")!.get("2026-11-29")).toBe(2);
    expect(w1.get("al_pallets")!.get("2026-11-29")).toBe(3.5);
    expect(w1.get("al_a_tiempo")!.get("2026-11-29")).toBe(50);
    expect(w1.get("al_tarde")!.get("2026-11-29")).toBe(1);
    expect(w1.get("al_prep_horas")!.get("2026-11-29")).toBe(2);
    expect(w1.get("al_respuesta_min")!.get("2026-11-29")).toBe(30);
    expect(s.get("w2")).toBeUndefined();
  });
  it("D-1080: creada a menos de 4 h de la recogida y no lista a tiempo, no cuenta en contra", () => {
    const ev = [
      { delivery_id: "c", kind: "ready", created_by: "w1", created_at: "2026-12-01T19:00:00Z" },
      { delivery_id: "c", kind: "picked_up", created_by: "d", created_at: "2026-12-01T18:00:00Z" },
    ];
    const s = seriesDeAlmacen(ev, [{ id: "c", approved_at: null, pallets: 1, created_at: "2026-12-01T16:00:00Z" }], dia).get("w1")!;
    expect(s.get("al_a_tiempo")!.get("2026-11-29")).toBeNull();
    expect(s.get("al_tarde")!.get("2026-11-29")).toBe(0);
    expect(s.get("al_listas")!.get("2026-11-29")).toBe(1);
  });
});

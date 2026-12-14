import { describe, it, expect } from "vitest";
import { colorDePct, minutosDeManejo, minutosEsperados, nivelDeScoring, puntajeDeEficiencia } from "./metas-de-choferes";

describe("metas de choferes (Robert, Phase 1)", () => {
  it("colores de %: verde ≥ 90, amarillo 75–89, rojo < 75", () => {
    expect(colorDePct(90)).toBe("verde");
    expect(colorDePct(89)).toBe("amarillo");
    expect(colorDePct(75)).toBe("amarillo");
    expect(colorDePct(74)).toBe("rojo");
    expect(colorDePct(null)).toBeNull();
  });
  it("niveles del Scoring: 0–30 negro, 30–60 rojo, 60–120 amarillo, 120–180 verde, 180+ azul", () => {
    expect(nivelDeScoring(0)?.horas).toBeNull();
    expect(nivelDeScoring(30)?.horas).toBe(30);
    expect(nivelDeScoring(119)?.horas).toBe(40);
    expect(nivelDeScoring(120)?.horas).toBe(45);
    expect(nivelDeScoring(180)?.bono).toBe(true);
    expect(nivelDeScoring(null)).toBeNull();
  });
  it("manejo planeado del texto de la ruta", () => {
    expect(minutosDeManejo("12 min")).toBe(12);
    expect(minutosDeManejo("1 h 12 min")).toBe(72);
    expect(minutosDeManejo("1 hour 5 mins")).toBe(65);
    expect(minutosDeManejo(null)).toBeNull();
  });
  it("Efficiency: esperados = manejo + pallets×7 (cliente) / ×6 (intertienda) + 5; score = 1 ÷ (esp ÷ reales)", () => {
    expect(minutosEsperados({ manejoMin: 20, pallets: 2, intertienda: false })).toBe(39);
    expect(minutosEsperados({ manejoMin: 20, pallets: 2, intertienda: true })).toBe(37);
    expect(minutosEsperados({ manejoMin: null, pallets: 2, intertienda: false })).toBeNull();
    expect(puntajeDeEficiencia(40, 50)).toBe(1.25);
    expect(puntajeDeEficiencia(null, 50)).toBeNull();
  });
});

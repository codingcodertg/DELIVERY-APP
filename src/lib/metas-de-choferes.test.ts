import { describe, it, expect } from "vitest";
import { puntajeDeScoring, colorDePct, manejoEstimadoMin, minutosDeManejo, pctDeEficiencia, minutosEsperados, nivelDeScoring, puntajeDeEficiencia } from "./metas-de-choferes";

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
  it("Efficiency: esperados = manejo + pallets×7 (cliente) / ×6 (intertienda) + 5; efficiency = esp ÷ reales (más alto = mejor)", () => {
    expect(minutosEsperados({ manejoMin: 20, pallets: 2, intertienda: false })).toBe(39);
    expect(minutosEsperados({ manejoMin: 20, pallets: 2, intertienda: true })).toBe(37);
    expect(minutosEsperados({ manejoMin: null, pallets: 2, intertienda: false })).toBeNull();
    expect(puntajeDeEficiencia(40, 50)).toBe(0.8);
    // 16-dic: entre 0 y 1; más rápido de lo esperado = 1 (100 %).
    expect(puntajeDeEficiencia(50, 40)).toBe(1);
    expect(pctDeEficiencia(1.07)).toBe(107);
    // McAllen → Pharr en línea recta ≈ 6.9 mi × 1.41 ÷ 39.5 mph ≈ 15 min.
    expect(manejoEstimadoMin({ lat: 26.2034, lng: -98.23 }, { lat: 26.1948, lng: -98.1836 })).toBeGreaterThan(2);
    expect(puntajeDeEficiencia(null, 50)).toBeNull();
  });
  it("Puntaje = (Uso + Precisión) × Efficiency (0–1), máx. 200 (Robert, 16-dic)", () => {
    expect(puntajeDeScoring(100, 100, 1)).toBe(200);
    expect(puntajeDeScoring(100, 100, 0.5)).toBe(100); // amarillo
    expect(nivelDeScoring(100)?.horas).toBe(40);
    expect(puntajeDeScoring(100, 0, 1)).toBe(100); // Ernesto: marca todo al final del día
    expect(puntajeDeScoring(100, 100, 2)).toBe(200); // nunca pasa de 200
    expect(puntajeDeScoring(90, 80, null)).toBe(170); // sin Efficiency: × 1
    expect(puntajeDeScoring(56, 61, 1)).toBe(117);
    expect(puntajeDeScoring(null, 80, 1)).toBeNull();
  });
});

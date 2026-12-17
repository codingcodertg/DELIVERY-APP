import { describe, expect, it } from "vitest";
import { AVISO_DESCANSO_PRIMERO_MS, AVISO_DESCANSO_REPITE_MS, tocaAvisoDeDescanso } from "@/lib/timetracker/fichaje-del-hub";
import { esSesionCorta } from "@/lib/timetracker/live-session";

const H = 3600 * 1000;
const ahora = Date.UTC(2026, 11, 16, 20, 0, 0);

describe("aviso de descanso (5,5 h sin descanso, repite cada 30 min)", () => {
  it("antes de 5,5 h no avisa", () => {
    expect(tocaAvisoDeDescanso({ trabajadoMs: 5.4 * H, descansoHecho: false, ahoraMs: ahora, ultimoAvisoMs: null })).toBe(false);
  });
  it("a las 5,5 h avisa la primera vez", () => {
    expect(AVISO_DESCANSO_PRIMERO_MS).toBe(5.5 * H);
    expect(tocaAvisoDeDescanso({ trabajadoMs: 5.5 * H, descansoHecho: false, ahoraMs: ahora, ultimoAvisoMs: null })).toBe(true);
  });
  it("no repite antes de 30 min y sí a los 30", () => {
    expect(AVISO_DESCANSO_REPITE_MS).toBe(30 * 60 * 1000);
    expect(tocaAvisoDeDescanso({ trabajadoMs: 6 * H, descansoHecho: false, ahoraMs: ahora, ultimoAvisoMs: ahora - 29 * 60000 })).toBe(false);
    expect(tocaAvisoDeDescanso({ trabajadoMs: 6 * H, descansoHecho: false, ahoraMs: ahora, ultimoAvisoMs: ahora - 30 * 60000 })).toBe(true);
  });
  it("con un descanso registrado ya no avisa", () => {
    expect(tocaAvisoDeDescanso({ trabajadoMs: 8 * H, descansoHecho: true, ahoraMs: ahora, ultimoAvisoMs: null })).toBe(false);
  });
});

describe("sesiones de menos de 1 minuto", () => {
  it("menos de 60 s es corta; 60 s ya no", () => {
    expect(esSesionCorta(0)).toBe(true);
    expect(esSesionCorta(59)).toBe(true);
    expect(esSesionCorta(60)).toBe(false);
    expect(esSesionCorta(null)).toBe(true);
  });
});

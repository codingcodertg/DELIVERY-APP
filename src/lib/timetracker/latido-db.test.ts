import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LATIDO_DB_MS, LATIDO_LOCAL_MS, tocaGuardarEnBase, tocaLatidoLocal } from "./latido-db";
import { LATIDO_MAX_MS } from "./live-session";

describe("latido a la base cada 120 s (Disk IO, D-1004)", () => {
  it("la primera vez guarda; luego espera el intervalo", () => {
    expect(tocaGuardarEnBase(null, 1_000)).toBe(true);
    expect(tocaGuardarEnBase(1_000, 1_000 + 10_000)).toBe(false);
    expect(tocaGuardarEnBase(1_000, 1_000 + LATIDO_DB_MS - 1)).toBe(false);
    expect(tocaGuardarEnBase(1_000, 1_000 + LATIDO_DB_MS)).toBe(true);
  });
  it("si el reloj retrocede, guarda", () => {
    expect(tocaGuardarEnBase(50_000, 10_000)).toBe(true);
  });
  it("muy por debajo de lo que el cron tolera sin latido", () => {
    expect(LATIDO_DB_MS * 5).toBeLessThanOrEqual(LATIDO_MAX_MS);
  });
});

describe("latido local por tiempo, no por el segundo (timer que se paraba solo)", () => {
  it("pestaña en segundo plano: ticks de minuto en minuto con el resto entre 10 fijo — late en cada uno", () => {
    const inicio = 1_000_000;
    let ultimo: number | null = null;
    let latidos = 0;
    let latidosViejos = 0;
    // Tras 5 min visible, 20 min estrangulada: un tick cada 60 s, siempre en el segundo 7 de su decena.
    for (let ahora = inicio + 307_000; ahora <= inicio + 307_000 + 20 * 60_000; ahora += 60_000) {
      const el = Math.floor((ahora - inicio) / 1000);
      if (el % 10 === 0) latidosViejos++;
      if (tocaLatidoLocal(ultimo, ahora)) { ultimo = ahora; latidos++; }
    }
    expect(latidosViejos).toBe(0); // la regla vieja no guardaba nada en 20 min → 305 cortaba la fila
    expect(latidos).toBe(21);
  });
  it("pestaña visible: uno cada diez segundos, como antes", () => {
    let ultimo: number | null = null;
    let n = 0;
    for (let s = 1; s <= 60; s++) if (tocaLatidoLocal(ultimo, s * 1000)) { ultimo = s * 1000; n++; }
    expect(n).toBe(6);
    expect(LATIDO_LOCAL_MS).toBe(10_000);
  });
  it("el cronómetro ya no usa el resto entre 10", () => {
    const c = readFileSync("src/components/timetracker/Cronometro.tsx", "utf8");
    expect(c).not.toMatch(/el % 10 === 0/);
    expect(c).toMatch(/tocaLatidoLocal\(ultimoLatidoLocalRef\.current, ahora\)/);
  });
});

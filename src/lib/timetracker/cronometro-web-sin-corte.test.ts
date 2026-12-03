import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CAP_CLOSE_NOTE, CIERRES_AUTOMATICOS, cierreTopeWeb, pasoElTopeWeb, sigueElLatido, TOPE_WEB_MS, WEB_SOURCE,
} from "./live-session";
import { cerrarSesionesHuerfanas, type FetchLike } from "./live-session-cron";

// 372 (2026-12-02): el cronómetro web no se para solo; el escritorio sigue con latido, huérfanas y 305.
const MIN = 60_000;

describe("marca de origen", () => {
  it("solo las filas web (timer) se libran de la regla del latido", () => {
    expect(WEB_SOURCE).toBe("timer");
    expect(sigueElLatido("timer")).toBe(false);
    expect(sigueElLatido("desktop")).toBe(true);
    expect(sigueElLatido("manual")).toBe(true);
    expect(sigueElLatido(null)).toBe(true);
  });
});

describe("tope de 10 h", () => {
  const start = Date.UTC(2026, 11, 2, 14, 0);
  it("solo para filas web pasadas de 10 h", () => {
    expect(pasoElTopeWeb({ source: "timer", startMs: start }, start + TOPE_WEB_MS)).toBe(false);
    expect(pasoElTopeWeb({ source: "timer", startMs: start }, start + TOPE_WEB_MS + 1)).toBe(true);
    expect(pasoElTopeWeb({ source: "desktop", startMs: start }, start + 20 * 3600_000)).toBe(false);
  });
  it("cierra en arranque + 10 h, menos comida y descansos, con la marca para revisar", () => {
    expect(cierreTopeWeb({ startMs: start, lunchSeconds: 1800, breakSeconds: 600, idleSeconds: 0 })).toEqual({
      isLive: false, endMs: start + TOPE_WEB_MS, durationSeconds: 36000 - 2400, liveNote: CAP_CLOSE_NOTE,
    });
  });
  it("un cierre por tope no se reabre nunca", () => {
    expect(CIERRES_AUTOMATICOS).not.toContain(CAP_CLOSE_NOTE);
  });
});

describe("cron de huérfanas", () => {
  it("no cierra filas web sin latido; las de escritorio sí", async () => {
    const now = Date.now();
    const patches: string[] = [];
    const f: FetchLike = async (url, init) => {
      if (!init?.method) {
        return { ok: true, status: 200, json: async () => [
          { id: "web", start_ms: now - 3 * 3600_000, end_ms: now - 2 * 3600_000, source: "timer" },
          { id: "desk", start_ms: now - 3 * 3600_000, end_ms: now - 40 * MIN, source: "desktop" },
        ] };
      }
      patches.push(url);
      return { ok: true, status: 204, json: async () => null };
    };
    const r = await cerrarSesionesHuerfanas({ url: "https://x", key: "k", now, fetchImpl: f });
    expect(r.cerradas).toBe(1);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toContain("id=eq.desk");
  });
});

describe("migración 372", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/372_cronometro_web_sin_corte.sql"), "utf8");
  it("exime a las filas web del corte de 305 y conserva el corte para el resto", () => {
    expect(sql).toMatch(/OLD\.source = 'timer'/);
    expect(sql).toContain("'closed:guard'");
    expect(sql).toContain("NEW.end_ms - OLD.end_ms > 960000");
  });
  it("programa el tope y usa la misma nota que la pantalla", () => {
    expect(sql).toContain("cron.schedule('tt-tope-web-10h'");
    expect(sql).toContain(`'${CAP_CLOSE_NOTE}'`);
    expect(sql).toContain("36000000");
  });
});

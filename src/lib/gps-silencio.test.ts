import { describe, expect, it } from "vitest";
import { silencioCorto, silencioDelGps, type DatosDelSilencio } from "./gps-silencio";
import { porQueNoReporta } from "./gps-del-turno";

const AHORA = Date.parse("2026-12-16T18:00:00Z"); // mediodía en Texas
const hace = (min: number) => new Date(AHORA - min * 60_000).toISOString();
const turno = (o: Partial<DatosDelSilencio["turnos"][number]> = {}) => ({ started_at: hace(180), ended_at: null, note: "auto: carga", app: "apk/14 · web 1.0.0", gps: "live", ...o });
const s = (o: Partial<DatosDelSilencio>) => silencioDelGps({ ahora: AHORA, turnos: [turno()], ultimo: { recorded_at: hace(40), battery_pct: 60 }, marcas: [], ...o });

describe("silencioDelGps", () => {
  it("reportando, o recién empezado: nada", () => {
    expect(s({ ultimo: { recorded_at: hace(14) } })).toBeNull();
    expect(s({ turnos: [turno({ started_at: hace(5) })], ultimo: null })).toBeNull();
  });
  it("lo que el teléfono dijo manda sobre lo que se deduce", () => {
    const con = (t: Parameters<typeof turno>[0], bateria = 60) => s({ turnos: [turno(t)], ultimo: { recorded_at: hace(40), battery_pct: bateria } })?.motivo;
    expect(con({ app: "navegador · web 1.0.0" })).toBe("navegador");
    expect(con({ gps: "denied" }, 3)).toBe("sin_permiso");
    expect(con({ gps: "unavailable" })).toBe("ubicacion_apagada");
    expect(con({}, 4)).toBe("bateria");
    expect(con({ app: "apk/5 · web 1.0.0" })).toBe("apk_vieja");
    expect(con({ app: "apk/7 · web 1.0.0" })).toBe("sin_red_o_cerrada");
    expect(con({ app: null, gps: null })).toBe("sin_red_o_cerrada");
  });
  it("un punto de antes del turno no cuenta: ni sus minutos ni su batería", () => {
    expect(s({ ultimo: { recorded_at: hace(300), battery_pct: 2 } })).toMatchObject({ motivo: "sin_red_o_cerrada", minutos: null });
    expect(s({})?.minutos).toBe(40);
  });
  it("marca órdenes hoy y no hubo turno: iPhone o navegador", () => {
    const m = [AHORA - 60 * 60_000];
    expect(s({ turnos: [], ultimo: null, marcas: m })).toMatchObject({ motivo: "sin_turno", hayQueHacer: true });
    expect(s({ turnos: [], ultimo: null, marcas: [AHORA - 5 * 60_000] })).toBeNull();
    expect(s({ turnos: [], ultimo: null, marcas: [AHORA - 30 * 3_600_000] })).toBeNull();
    expect(s({ turnos: [], ultimo: null })).toBeNull();
  });
  it("entre viaje y viaje, con un turno cerrado hoy: el silencio es normal", () => {
    expect(s({ turnos: [turno({ ended_at: hace(60) })], marcas: [AHORA - 60 * 60_000] })).toBeNull();
  });
  it("turno olvidado de otro día: nota, no alarma; y si marca hoy desde otro aparato, eso", () => {
    const viejo = [turno({ started_at: hace(3 * 1440) })];
    expect(s({ turnos: viejo, ultimo: null })).toMatchObject({ motivo: "turno_olvidado", hayQueHacer: false });
    expect(s({ turnos: viejo, ultimo: null, marcas: [AHORA - 60 * 60_000] })?.motivo).toBe("sin_turno");
    expect(s({ turnos: [turno({ started_at: hace(3 * 1440), note: null })], ultimo: null })?.motivo).toBe("sin_red_o_cerrada");
  });
  it("desde las 7 PM el GPS está apagado para todos: callar es lo normal", () => {
    const con = (ahora: string) => s({ ahora: Date.parse(ahora), turnos: [turno()], ultimo: { recorded_at: hace(40) }, marcas: [AHORA] });
    expect(con("2026-12-17T00:59:00Z")).not.toBeNull(); // 18:59
    expect(con("2026-12-17T01:00:00Z")).toBeNull();     // 19:00
  });
  it("el tiempo, corto", () => expect([null, 42, 180, 6 * 1440].map(silencioCorto)).toEqual(["", "42m", "3h", "6d"]));
});

describe("el aviso del Gestor, con lo que trae el hueco", () => {
  const ahora = new Date(AHORA);
  it("reconoce el navegador aunque lleve la versión web detrás (D-836 la añade; antes dejaba de reconocerlo)", () => {
    expect(porQueNoReporta({ app: "navegador · web 1.0.0" }, false, ahora)).toBe("browser, not the app");
  });
  it("batería agotada y turno de otro día", () => {
    expect(porQueNoReporta({ app: "apk/14", gps: "live", bateria: 4, desde: hace(60) }, true, ahora)).toBe("apk/14, batería al 4%");
    expect(porQueNoReporta({ app: "apk/14", bateria: 80, desde: hace(6 * 1440) }, false, ahora)).toBe("apk/14, shift open since 2026-12-10");
  });
});

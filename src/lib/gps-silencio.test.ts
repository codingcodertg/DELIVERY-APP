import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { avisosDeSilencio, silencioDelGps, type DatosDelSilencio } from "./gps-silencio";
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
    // A mano y de otro día: apagado hasta la primera orden de hoy; desde ahí, callar sí es un fallo.
    const aMano = [turno({ started_at: hace(3 * 1440), note: null })];
    expect(s({ turnos: aMano, ultimo: null })).toBeNull();
    expect(s({ turnos: aMano, ultimo: null, marcas: [AHORA - 60 * 60_000] })?.motivo).toBe("sin_red_o_cerrada");
  });
  it("desde las 7 PM el GPS está apagado para todos: callar es lo normal", () => {
    const con = (ahora: string) => s({ ahora: Date.parse(ahora), turnos: [turno()], ultimo: { recorded_at: hace(40) }, marcas: [AHORA] });
    expect(con("2026-12-17T00:59:00Z")).not.toBeNull(); // 18:59
    expect(con("2026-12-17T01:00:00Z")).toBeNull();     // 19:00
  });
});

describe("avisosDeSilencio: la lista del aviso del Gestor", () => {
  const SEIS = Date.parse("2026-12-17T00:00:00Z"); // las 6 PM en Texas
  const T = { lat: 30, lng: -90 };
  const choferes = [{ id: "a", full_name: "Chofer A" }, { id: "b", full_name: "Chofer B" }];
  const HUECO = { driverId: "a", app: "apk/14", gps: "denied", desde: hace(180), bateria: 60 };
  const lista = (ahora: number, o: Partial<Parameters<typeof avisosDeSilencio>[0]> = {}) => avisosDeSilencio({
    ahora, choferes, huecos: [HUECO], turnos: [{ ...turno(), driver_id: "a" }], ubicaciones: [], eventos: [], tiendas: [T], ...o });
  const punto = (ms: number, sitio = { lat: 31, lng: -90 }) => ({ driver_id: "a", recorded_at: new Date(ms).toISOString(), battery_pct: 60, ...sitio });
  const marca = (created_by: string, ms: number) => ({ created_by, kind: "delivered", created_at: new Date(ms).toISOString() });
  it("en turno y callado: con su porqué", () => {
    expect(lista(AHORA, { ubicaciones: [punto(AHORA - 50 * 60_000), punto(AHORA - 40 * 60_000)], turnos: [{ ...turno({ gps: "denied" }), driver_id: "a" }] }))
      .toMatchObject([{ driver: "Chofer A", quietForMin: 40, motivo: "sin_permiso" }]);
  });
  it("la app y el estado del GPS (D-714) siguen entre paréntesis, y el porqué va detrás, no en su lugar", () => {
    const [a] = lista(AHORA);
    expect(porQueNoReporta(a.hueco, false, new Date(AHORA))).toBe("apk/14, location permission denied");
    expect(lista(AHORA, { huecos: [], turnos: [], eventos: [marca("b", AHORA - 60 * 60_000)] })[0].hueco).toBeNull();
    const pagina = readFileSync("src/app/(app)/routes/page.tsx", "utf8");
    expect(pagina).toContain('const porQue = porQueNoReporta(g.hueco, t("en", "es") === "es");');
    expect(pagina).toContain('${porQue ? `, ${porQue}` : ""}): ${t(g.en, g.es)}`');
    // El título solo deja de decir «en turno» si alguno de la lista no tiene turno.
    expect(pagina).toContain('trackingIssues.some((g) => g.motivo === "sin_turno")');
  });
  it("sin turno pero marcando hoy (iPhone): sale; las marcas de la oficina no cuentan, y sin marcas tampoco", () => {
    const eventos = [marca("b", AHORA - 60 * 60_000), marca("oficina", AHORA - 60 * 60_000)];
    expect(lista(AHORA, { huecos: [], turnos: [], eventos })).toMatchObject([{ driver: "Chofer B", quietForMin: null, motivo: "sin_turno" }]);
    expect(lista(AHORA, { huecos: [], turnos: [] })).toEqual([]);
  });
  it("solo los choferes que la pantalla puede ver", () => {
    expect(lista(AHORA, { choferes: [], eventos: [marca("b", AHORA - 60 * 60_000)] })).toEqual([]);
  });
  it("un turno automático olvidado de otro día no alarma", () => {
    expect(lista(AHORA, { turnos: [{ ...turno({ started_at: hace(3 * 1440) }), driver_id: "a" }] })).toEqual([]);
  });
  it("después de un corte normal, nada: ni desde las 7, ni tras llegar a una tienda desde las 6; en la calle, sí avisa", () => {
    const ahora = SEIS + 40 * 60_000;
    const llego = SEIS + 10 * 60_000;
    expect(lista(ahora, { ubicaciones: [punto(llego, T)] })).toEqual([]);
    expect(lista(ahora, { ubicaciones: [punto(llego)] })).toHaveLength(1);
    expect(lista(ahora, { ubicaciones: [punto(SEIS - 60 * 60_000, T)] })).toHaveLength(1); // calló en la tienda a las 5: eso no es el corte
    expect(lista(SEIS + 60 * 60_000, { ubicaciones: [punto(llego)], eventos: [marca("b", AHORA)] })).toEqual([]);
  });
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

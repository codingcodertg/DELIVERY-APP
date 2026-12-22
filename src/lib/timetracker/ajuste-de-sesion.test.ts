import { describe, expect, it } from "vitest";
import { edicionDeSesion, horaLocal, pagadoDelAjuste, rangoLocal, reparteDescuento, sesionDeLaSolicitud, solicitudesPendientes, ventanaDeSesion } from "./ajuste-de-sesion";
import type { Session, TimeRequest } from "./types";

// Editar una sesión del cronómetro o aprobar un ajuste (revisión del 2026-12-22, puntos 2 y 4). Datos inventados.
const DIA = "2026-12-15";
const { startMs, endMs } = rangoLocal(DIA, "08:00", "17:00");
const ses = (x: Partial<Session> = {}): Session => ({
  id: "s1", employeeUid: "beto", date: DIA, startMs, endMs, durationSeconds: 8 * 3600, lunchSeconds: 3600, breakSeconds: 0, idleSeconds: 0, payrollId: null, ...x,
} as Session);
const de = (s: Session) => ({ date: s.date!, from: horaLocal(s.startMs), to: horaLocal(s.endMs) });

describe("edicionDeSesion", () => {
  it("abrir y guardar sin cambiar nada no escribe: 8 h siguen siendo 8 h, segundos incluidos", () => {
    const s = ses({ startMs: startMs + 17_000, endMs: endMs + 41_000 });
    expect(edicionDeSesion(s, de(s))).toMatchObject({ cambia: false, pagadoSegundos: 8 * 3600 });
  });
  it("salir una hora después suma una hora, no el almuerzo", () => {
    const r = edicionDeSesion(ses(), { ...de(ses()), to: "18:00" });
    expect(r).toMatchObject({ cambia: true, pagadoSegundos: 9 * 3600, patch: { startMs, endMs: endMs + 3600_000, durationSeconds: 9 * 3600 } });
  });
  it("el extremo que no se movió conserva sus segundos: sumar una hora es exactamente una hora más", () => {
    const s = ses({ startMs: startMs + 17_000, endMs, durationSeconds: 8 * 3600 - 17 });
    const r = edicionDeSesion(s, { ...de(s), to: "18:00" });
    expect(r.pagadoSegundos).toBe(9 * 3600 - 17);
    expect(r.patch.startMs).toBe(startMs + 17_000);
  });
  it("descuenta almuerzo, pausas e inactividad", () => {
    const s = ses({ lunchSeconds: 1800, breakSeconds: 600, idleSeconds: 2400, durationSeconds: 9 * 3600 - 4800 });
    expect(edicionDeSesion(s, { ...de(s), from: "09:00" }).pagadoSegundos).toBe(8 * 3600 - 4800);
  });
  it("nunca sale negativo", () => {
    expect(edicionDeSesion(ses(), { ...de(ses()), to: "08:30" }).pagadoSegundos).toBe(0);
  });
  it("cambiar solo el día sí es un cambio", () => {
    expect(edicionDeSesion(ses(), { ...de(ses()), date: "2026-12-14" })).toMatchObject({ cambia: true, pagadoSegundos: 8 * 3600 });
  });
});

describe("aprobar un ajuste", () => {
  it("si otra sesión parte el rango en dos, el descuento se aplica una sola vez", () => {
    expect(reparteDescuento([4 * 3600, 3 * 3600], 3600)).toEqual([{ pagado: 3 * 3600, descontado: 3600 }, { pagado: 3 * 3600, descontado: 0 }]);
    expect(reparteDescuento([1800, 3 * 3600], 3600)).toEqual([{ pagado: 0, descontado: 1800 }, { pagado: 3 * 3600 - 1800, descontado: 1800 }]);
  });
  it("lo que se enseña antes de aprobar ya va sin el almuerzo", () => {
    expect(pagadoDelAjuste(ses(), { date: DIA, fromTime: "08:00", toTime: "18:00" })).toEqual({ rango: 10 * 3600, almuerzo: 3600, pausas: 0, inactivo: 0, pagado: 9 * 3600 });
  });
  it("una sesión ya pagada, o que no aparece, detiene la aprobación", () => {
    expect(sesionDeLaSolicitud([ses()], "s1", "beto")).toMatchObject({ estado: "libre" });
    expect(sesionDeLaSolicitud([ses({ payrollId: "p1" })], "s1", "beto")).toMatchObject({ estado: "pagada" });
    expect(sesionDeLaSolicitud([ses()], "otra", "beto")).toEqual({ estado: "no-esta" });
  });
  it("la solicitud tiene que ser del dueño de la sesión", () => {
    expect(sesionDeLaSolicitud([ses()], "s1", "otra")).toEqual({ estado: "no-esta" });
    expect(sesionDeLaSolicitud([ses({ employeeUid: "" })], "s1", "")).toEqual({ estado: "no-esta" });
  });
  it("la sesión se busca una semana a cada lado: el ajuste puede haberla cambiado de día", () => {
    expect(ventanaDeSesion("2026-12-15")).toEqual(["2026-12-07", "2026-12-23"]);
  });
});

describe("solicitudesPendientes: lo que falta por resolver antes de pagar", () => {
  const sol = (x: Partial<TimeRequest>, date: string) => ({ id: "r", employeeUid: "beto", type: "adjust", status: "pending", payload: { date }, ...x }) as TimeRequest;
  it("solo las pendientes de esa persona y de ese periodo", () => {
    const todas = [sol({}, "2026-12-15"), sol({ status: "approved" }, "2026-12-15"), sol({ employeeUid: "otra" }, "2026-12-15"), sol({}, "2026-12-18")];
    expect(solicitudesPendientes(todas, "beto", "2026-12-11", "2026-12-17")).toHaveLength(1);
  });
});

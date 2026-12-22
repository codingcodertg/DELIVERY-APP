import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { decideTurnoAutomatico, NOTA_TURNO_AUTOMATICO, ordenesCargadasDe, trabajoHoy, turnoAutomaticoVencido, turnoEnciendeElGps } from "./turno-automatico";
import { HEARTBEAT_MS, MIN_INTERVAL_MS, MIN_MOVE_M } from "./location-filter";

/** D-831: el turno del chofer empieza al cargar la primera orden y termina con la última entrega. */
const leer = (r: string) => readFileSync(r, "utf8").split("\r\n").join("\n");
const O = (assigned_driver: string | null, stage: string) => ({ assigned_driver, stage });
const auto = { note: NOTA_TURNO_AUTOMATICO, ended_at: null };
const manual = { note: null, ended_at: null };

describe("órdenes cargadas de un chofer", () => {
  it("cuenta las suyas en picked_up, por nombre y sin espacios de más", () => {
    const ordenes = [O("Juan Pérez", "picked_up"), O("Juan Pérez ", "picked_up"), O("Juan Pérez", "delivered"), O("Otro", "picked_up")];
    expect(ordenesCargadasDe(ordenes, "Juan Pérez")).toBe(2);
    expect(ordenesCargadasDe(ordenes, null)).toBe(0);
  });
});

describe("decideTurnoAutomatico", () => {
  it("abre al cargar la primera orden si no hay turno; no abre dos veces", () => {
    expect(decideTurnoAutomatico({ ordenes: [O("Juan", "picked_up")], nombre: "Juan", turnoAbierto: null, nativa: true })).toBe("abrir");
    expect(decideTurnoAutomatico({ ordenes: [O("Juan", "picked_up")], nombre: "Juan", turnoAbierto: auto, nativa: true })).toBeNull();
    expect(decideTurnoAutomatico({ ordenes: [O("Juan", "picked_up")], nombre: "Juan", turnoAbierto: manual, nativa: true })).toBeNull();
  });
  it("cierra con la última entrega, solo si el turno es automático", () => {
    const todo = [O("Juan", "delivered"), O("Juan", "delivered")];
    expect(decideTurnoAutomatico({ ordenes: todo, nombre: "Juan", turnoAbierto: auto, nativa: true })).toBe("cerrar");
    expect(decideTurnoAutomatico({ ordenes: todo, nombre: "Juan", turnoAbierto: manual, nativa: true })).toBeNull();
    expect(decideTurnoAutomatico({ ordenes: todo, nombre: "Juan", turnoAbierto: null, nativa: true })).toBeNull();
  });
  it("fuera de la app Android no decide nada: ahí no hay GPS que valga", () => {
    expect(decideTurnoAutomatico({ ordenes: [O("Juan", "picked_up")], nombre: "Juan", turnoAbierto: null, nativa: false })).toBeNull();
    expect(decideTurnoAutomatico({ ordenes: [], nombre: "Juan", turnoAbierto: auto, nativa: false })).toBeNull();
  });
  it("una orden lista pero aún no cargada no abre turno", () => {
    expect(decideTurnoAutomatico({ ordenes: [O("Juan", "ready")], nombre: "Juan", turnoAbierto: null, nativa: true })).toBeNull();
  });
});

describe("el turno no sigue de noche por una orden olvidada", () => {
  const hoy = "2026-12-16";
  const C = (delivery_date: string | null) => ({ assigned_driver: "Juan", stage: "picked_up", delivery_date });
  const d = (ordenes: ReturnType<typeof C>[], turnoAbierto: typeof auto | typeof manual | null, cargado = true) => decideTurnoAutomatico({ ordenes, nombre: "Juan", turnoAbierto, nativa: true, hoy, cargado });
  it("una «recogida» con fecha pasada ni abre ni mantiene el turno; una de hoy, de otro día por venir o sin fecha, sí", () => {
    expect(d([C("2026-12-12")], null)).toBeNull();
    expect(d([C("2026-12-12")], auto)).toBe("cerrar");
    expect(d([C("2026-12-12"), C(hoy)], auto)).toBeNull();
    for (const f of [hoy, "2026-12-17", null]) expect(d([C(f)], null)).toBe("abrir");
  });
  it("un turno a mano no lo toca", () => expect(d([C("2026-12-12")], manual)).toBeNull());
  it("sin las órdenes cargadas todavía no decide: antes cerraba y reabría el turno en cada arranque", () => {
    expect(d([], auto, false)).toBeNull();
    expect(d([C(hoy)], null, false)).toBeNull();
  });
  it("entre dos viajes sigue abierto mientras le quede algo de HOY por recoger («hasta la última orden»)", () => {
    const O2 = (stage: string, delivery_date: string, assigned_driver = "Juan") => ({ assigned_driver, stage, delivery_date });
    const con = (o: ReturnType<typeof O2>, started_at = "2026-12-16T15:00:00Z") =>
      decideTurnoAutomatico({ ordenes: [O2("delivered", hoy), o], nombre: "Juan", turnoAbierto: { ...auto, started_at }, nativa: true, hoy, cargado: true });
    for (const e of ["approved", "fulfilling", "ready"]) expect(con(O2(e, hoy))).toBeNull();
    for (const o of [O2("pending", hoy), O2("canceled", hoy), O2("ready", "2026-12-17"), O2("ready", "2026-12-15"), O2("ready", hoy, "Otro")]) expect(con(o)).toBe("cerrar");
    // Un turno de AYER no lo sostiene lo de hoy: se cierra y la primera carga abre el de hoy. Ni lo de hoy lo abre.
    expect(con(O2("ready", hoy), "2026-12-15T15:00:00Z")).toBe("cerrar");
    expect(decideTurnoAutomatico({ ordenes: [O2("ready", hoy)], nombre: "Juan", turnoAbierto: null, nativa: true, hoy, cargado: true })).toBeNull();
  });
  it("vencido: automático y de un día anterior, lleve la carga que lleve", () => {
    const v = { note: NOTA_TURNO_AUTOMATICO, diaDeInicio: "2026-12-15", hoy };
    expect(turnoAutomaticoVencido(v)).toBe(true);
    expect(turnoAutomaticoVencido({ ...v, note: null })).toBe(false);
    expect(turnoAutomaticoVencido({ ...v, diaDeInicio: hoy })).toBe(false);
    // Ayer se apagó en el corte con carga de hoy arriba: se cierra, y esa misma carga abre el turno de hoy.
    expect(d([C(hoy)], { ...auto, started_at: "2026-12-15T15:00:00Z" } as typeof auto)).toBe("cerrar");
    expect(d([C(hoy)], null)).toBe("abrir");
  });
  it("pasado el corte de hoy nada abre un turno, y el automático se cierra aunque quede carga", () => {
    const x = (turnoAbierto: typeof auto | typeof manual | null, cargado = true) => decideTurnoAutomatico({ ordenes: [C(hoy)], nombre: "Juan", turnoAbierto, nativa: true, hoy, cargado, apagado: true });
    expect(x(null)).toBeNull();
    expect(x(auto)).toBe("cerrar");
    expect(x(auto, false)).toBe("cerrar");
    expect(x(manual)).toBeNull();
  });
  it("qué turno abierto enciende el GPS: el de hoy; el de otro día a mano, con la primera orden de hoy; el automático, nunca", () => {
    const e = (note: string | null, diaDeInicio: string, trabajo: boolean) => turnoEnciendeElGps({ note, diaDeInicio, hoy, trabajoHoy: trabajo });
    expect([e(null, hoy, false), e(NOTA_TURNO_AUTOMATICO, hoy, false)]).toEqual([true, true]);
    expect([e(null, "2026-12-15", false), e(null, "2026-12-15", true)]).toEqual([false, true]);
    expect([e(NOTA_TURNO_AUTOMATICO, "2026-12-15", false), e(NOTA_TURNO_AUTOMATICO, "2026-12-15", true)]).toEqual([false, false]);
  });
  it("trabajoHoy: recogió o entregó él, en el día de Texas", () => {
    const o = (x: object) => [{ assigned_driver: "Juan ", ...x }];
    expect(trabajoHoy(o({ pickup_gps_at: "2026-12-16T06:00:00Z" }), "Juan", hoy)).toBe(true);  // 00:00 en Texas
    expect(trabajoHoy(o({ pickup_gps_at: "2026-12-16T05:59:00Z" }), "Juan", hoy)).toBe(false); // 23:59 de ayer
    expect(trabajoHoy(o({ pod_delivered_at: "2026-12-16T15:00:00Z" }), "Juan", hoy)).toBe(true);
    expect(trabajoHoy(o({ pod_delivered_at: "2026-12-16T15:00:00Z" }), "Otro", hoy)).toBe(false);
  });
  it("LocationTracker pasa el día y espera a las órdenes", () => {
    expect(leer("src/components/LocationTracker.tsx")).toContain("hoy: todayISO(), cargado: ready && deliveries.length > 0");
  });
});

describe("precisión del recorrido (D-831: «exacto y preciso»)", () => {
  it("un punto cada 10 m o cada 5 s en movimiento, y cada minuto parado", () => {
    expect(MIN_MOVE_M).toBe(10);
    expect(MIN_INTERVAL_MS).toBe(5_000);
    expect(HEARTBEAT_MS).toBe(60_000);
    expect(leer("src/lib/useLiveLocation.ts")).toContain("const TIMED_INTERVAL_MS = 15_000;");
  });
});

describe("cableado", () => {
  it("LocationTracker aplica la regla y el turno automático nace con su nota", () => {
    const lt = leer("src/components/LocationTracker.tsx");
    expect(lt).toContain("decideTurnoAutomatico(");
    expect(lt).toContain("clockIn(me.id, NOTA_TURNO_AUTOMATICO)");
    expect(lt).toContain("clockOut(me.id)");
    // El corte (2026-12-21): apaga el GPS por sí mismo, no solo a través del cierre del turno, y a mano o automático.
    expect(lt).toContain("if (apagado || !turnoEnciendeElGps(");
    expect(lt).toContain('if (!que || (que === "abrir" && preguntando)) return;');
    expect(leer("src/lib/useLiveLocation.ts")).toContain("if (at >= tope) return;");
    const dp = leer("src/lib/data-provider.tsx");
    expect(dp).toContain("clockIn: (driverId: string, note?: string | null) => Promise<void>;");
    expect(dp).toContain("started_at: at, app: appActual(), note: note ?? null");
  });
});

import { DUENO_PROFILE_ID } from "@/lib/dueno";
import { describe, expect, it } from "vitest";
import { autoparoParaPersona, inactividadEnNavegador, limitesDeInactividad, MonitorInactividad, segundosPagados } from "./inactividad";

// Decisión del dueño (2026-12-13): sin descuento a los 5 min. Solo remotos: 30 min de inactividad total
// => se para en el inicio de la inactividad. Por debajo de 30 min se paga todo.
const M = 60_000;
const T0 = Date.UTC(2026, 11, 13, 15, 0, 0);
const nuevo = () => new MonitorInactividad(T0, limitesDeInactividad({ autoStopMin: 30 }));

describe("límites", () => {
  it("solo hay autoparo (30 por defecto); idleLimitMin ya no cuenta", () => {
    expect(limitesDeInactividad()).toMatchObject({ autoparoSeg: 1800, limiteSeg: 1800 });
    expect(limitesDeInactividad({ idleLimitMin: 5, autoStopMin: 0 })).toMatchObject({ autoparoSeg: 1800, limiteSeg: 1800 });
    expect(limitesDeInactividad({ autoStopMin: 45 })).toMatchObject({ autoparoSeg: 2700 });
  });
  it("solo los remotos; el navegador solo en modo cronómetro", () => {
    // Por ahora solo Andrés (AUTOPARO_EMPLOYEE_UIDS); otro remoto (p. ej. Saul Prueba) sigue como antes.
    expect(autoparoParaPersona("remote", DUENO_PROFILE_ID)).toBe(true);
    expect(autoparoParaPersona("inhouse", DUENO_PROFILE_ID)).toBe(false);
    expect(autoparoParaPersona("remote", "00000000-0000-0000-0000-000000000000")).toBe(false);
    expect(autoparoParaPersona("remote", null)).toBe(false);
    expect(inactividadEnNavegador("activity")).toBe(true);
    expect(inactividadEnNavegador("inout")).toBe(false);
  });
});

describe("por debajo de 30 min se paga", () => {
  it("29 min sin entrada: ni tramo ni descuento", () => {
    const m = nuevo();
    m.actividad(T0 + 1 * M);
    expect(m.revisar(T0 + 30 * M, true)).toBeNull();
    expect(m.segundos(T0 + 30 * M)).toBe(0);
  });
  it("un bloqueo de 20 min y vuelta: 0 s descontados", () => {
    const m = nuevo();
    m.bloqueo(T0 + 5 * M);
    expect(m.revisar(T0 + 24 * M, true)).toBeNull();
    m.actividad(T0 + 25 * M);
    expect(m.segundos(T0 + 60 * M)).toBe(0);
  });
});

describe("30 min de inactividad total", () => {
  it("para en la última entrada; lo pagado acaba ahí", () => {
    const m = nuevo();
    m.actividad(T0 + 10 * M);
    expect(m.revisar(T0 + 39 * M, true)).toBeNull();
    const a = m.revisar(T0 + 40 * M, true);
    expect(a).toEqual({ desdeMs: T0 + 10 * M, segundos: 1800 });
    expect(m.revisar(T0 + 41 * M, true)).toBeNull(); // una sola vez
    expect(segundosPagados({ transcurridoSeg: 600, comidaSeg: 0, descansoSeg: 0, inactivoSeg: m.segundos(a!.desdeMs) })).toBe(600);
  });
  it("bloqueado 30 min: para en el instante del bloqueo", () => {
    const m = nuevo();
    m.actividad(T0 + 9 * M);
    m.bloqueo(T0 + 10 * M);
    expect(m.revisar(T0 + 39 * M, true)).toBeNull();
    expect(m.revisar(T0 + 40 * M, true)?.desdeMs).toBe(T0 + 10 * M);
  });
  it("escritorio nuevo: copia su inicio; sin autodetección propia", () => {
    const m = nuevo();
    expect(m.revisar(T0 + 60 * M, false)).toBeNull();
    m.escritorio(T0 + 60 * M, { idle: true, idleSinceMs: T0 + 30 * M });
    expect(m.revisar(T0 + 60 * M, false)?.desdeMs).toBe(T0 + 30 * M);
  });
  it("pantalla congelada (teléfono) que vuelve a las 2 h: para en la última entrada", () => {
    const m = nuevo();
    m.actividad(T0 + 20 * M);
    expect(m.revisar(T0 + 140 * M, true)?.desdeMs).toBe(T0 + 20 * M);
  });
  it("reabrir una fila desde su último latido: si pasó 30 min, para ahí", () => {
    const m = nuevo();
    m.reiniciar(T0 + 60 * M, 0, T0 + 10 * M);
    expect(m.revisar(T0 + 60 * M, true)?.desdeMs).toBe(T0 + 10 * M);
  });
  it("un tramo del escritorio anterior a la fila empieza en la fila", () => {
    const m = nuevo();
    m.reiniciar(T0 + 20 * M);
    m.escritorio(T0 + 25 * M, { idle: true, idleSinceMs: T0 + 2 * M });
    expect(m.abiertoDesdeMs).toBe(T0 + 20 * M);
  });
});

describe("comida y descanso", () => {
  it("en comida no hay autoparo", () => {
    const m = nuevo();
    m.descanso(true, T0 + 1 * M);
    m.bloqueo(T0 + 2 * M);
    expect(m.revisar(T0 + 90 * M, true)).toBeNull();
  });
  it("al volver de la comida, los 30 min cuentan desde el fin de la comida", () => {
    const m = nuevo();
    m.descanso(true, T0);
    m.descanso(false, T0 + 60 * M);
    expect(m.revisar(T0 + 89 * M, true)).toBeNull();
    expect(m.revisar(T0 + 90 * M, true)?.desdeMs).toBe(T0 + 60 * M);
  });
});

describe("lo heredado y lo pagado", () => {
  it("reiniciar con base (recarga) conserva lo ya guardado", () => {
    const m = nuevo();
    m.reiniciar(T0, 420);
    expect(m.segundos(T0 + 10 * M)).toBe(420);
  });
  it("segundosPagados nunca baja de cero", () => {
    expect(segundosPagados({ transcurridoSeg: 3600, comidaSeg: 600, descansoSeg: 300, inactivoSeg: 0 })).toBe(2700);
    expect(segundosPagados({ transcurridoSeg: 100, comidaSeg: 0, descansoSeg: 0, inactivoSeg: 500 })).toBe(0);
  });
});

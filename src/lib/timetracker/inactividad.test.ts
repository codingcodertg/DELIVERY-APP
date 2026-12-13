import { describe, expect, it } from "vitest";
import { inactividadEnNavegador, limitesDeInactividad, MonitorInactividad, segundosPagados } from "./inactividad";

const M = 60_000;
const T0 = Date.UTC(2026, 11, 13, 15, 0, 0);
const nuevo = () => new MonitorInactividad(T0, limitesDeInactividad({ idleLimitMin: 5, autoStopMin: 30 }));

describe("límites", () => {
  it("5 / 30 por defecto; 0, vacío o basura = por defecto; el autoparo nunca antes del límite", () => {
    expect(limitesDeInactividad()).toMatchObject({ limiteSeg: 300, autoparoSeg: 1800 });
    expect(limitesDeInactividad({ idleLimitMin: 0, autoStopMin: "x" })).toMatchObject({ limiteSeg: 300, autoparoSeg: 1800 });
    expect(limitesDeInactividad({ idleLimitMin: 10, autoStopMin: 45 })).toMatchObject({ limiteSeg: 600, autoparoSeg: 2700 });
    expect(limitesDeInactividad({ idleLimitMin: 40, autoStopMin: 30 })).toMatchObject({ limiteSeg: 2400, autoparoSeg: 2400 });
  });
});

describe("autodetección (navegador / escritorio viejo)", () => {
  it("menos de 5 min sin entrada no es inactividad", () => {
    const m = nuevo();
    m.actividad(T0 + 1 * M);
    expect(m.revisar(T0 + 5 * M, true)).toBeNull();
    expect(m.inactivo).toBe(false);
    expect(m.segundos(T0 + 5 * M)).toBe(0);
  });

  it("a los 5 min se abre el tramo fechado en la última entrada: cuenta el tramo entero", () => {
    const m = nuevo();
    m.actividad(T0 + 10 * M);
    m.revisar(T0 + 15 * M, true);
    expect(m.inactivo).toBe(true);
    expect(m.abiertoDesdeMs).toBe(T0 + 10 * M);
    expect(m.segundos(T0 + 17 * M)).toBe(7 * 60);
  });

  it("la entrada cierra el tramo en ese instante y lo deja sumado", () => {
    const m = nuevo();
    m.revisar(T0 + 6 * M, true);
    m.actividad(T0 + 8 * M);
    expect(m.inactivo).toBe(false);
    expect(m.segundos(T0 + 60 * M)).toBe(8 * 60);
  });

  it("sin autodetección (escritorio nuevo) no se abre nada solo", () => {
    const m = nuevo();
    expect(m.revisar(T0 + 40 * M, false)).toBeNull();
    expect(m.segundos(T0 + 40 * M)).toBe(0);
  });

  it("dos tramos se suman sin solaparse", () => {
    const m = nuevo();
    m.revisar(T0 + 5 * M, true); m.actividad(T0 + 6 * M);      // 6 min
    m.revisar(T0 + 12 * M, true); m.actividad(T0 + 20 * M);    // 14 min (desde las +6)
    expect(m.segundos(T0 + 30 * M)).toBe(20 * 60);
  });
});

describe("autoparo a los 30 min", () => {
  it("avisa una vez, con el inicio del tramo; parar ahí no resta el tramo abierto", () => {
    const m = nuevo();
    m.revisar(T0 + 3 * M, true); m.actividad(T0 + 2 * M); // nada
    m.actividad(T0 + 10 * M);
    m.revisar(T0 + 16 * M, true);                       // abre en +10
    expect(m.revisar(T0 + 39 * M, true)).toBeNull();
    const a = m.revisar(T0 + 40 * M, true);
    expect(a).toEqual({ desdeMs: T0 + 10 * M, segundos: 30 * 60 });
    expect(m.revisar(T0 + 41 * M, true)).toBeNull();    // una sola vez
    // La fila se cierra en +10: transcurrido 10 min, inactivo hasta ahí 0 → se pagan 10 min.
    expect(segundosPagados({ transcurridoSeg: 10 * 60, comidaSeg: 0, descansoSeg: 0, inactivoSeg: m.segundos(a!.desdeMs) })).toBe(600);
  });

  it("una pestaña congelada (teléfono bloqueado) que despierta a las 2 h: tramo y autoparo en la última entrada", () => {
    const m = nuevo();
    m.actividad(T0 + 20 * M);
    const a = m.revisar(T0 + 140 * M, true);
    expect(a?.desdeMs).toBe(T0 + 20 * M);
  });
});

describe("bloqueo / suspensión", () => {
  it("abre el tramo en el instante del bloqueo y la vuelta (entrada) lo cierra: se cuenta una vez", () => {
    const m = nuevo();
    m.actividad(T0 + 1 * M);
    m.bloqueo(T0 + 2 * M);
    m.escritorio(T0 + 4 * M, { idle: true, idleSinceMs: T0 + 2 * M }); // el escritorio nuevo dice lo mismo
    m.revisar(T0 + 9 * M, true);
    m.actividad(T0 + 9 * M);
    expect(m.segundos(T0 + 9 * M)).toBe(7 * 60);
  });

  it("si ya estaba inactivo antes del bloqueo, se queda el inicio más antiguo", () => {
    const m = nuevo();
    m.actividad(T0 + 1 * M);
    m.revisar(T0 + 7 * M, true);
    m.bloqueo(T0 + 8 * M);
    expect(m.abiertoDesdeMs).toBe(T0 + 1 * M);
  });

  it("bloqueo de pocos segundos: solo esos segundos", () => {
    const m = nuevo();
    m.bloqueo(T0 + 60_000);
    m.actividad(T0 + 69_000);
    expect(m.segundos(T0 + 2 * M)).toBe(9);
  });
});

describe("descansos (no contar dos veces)", () => {
  it("en comida no se abre tramo ni hay autoparo", () => {
    const m = nuevo();
    m.descanso(true, T0 + 1 * M);
    m.bloqueo(T0 + 2 * M);
    m.escritorio(T0 + 3 * M, { idle: true, idleSinceMs: T0 + 1 * M });
    expect(m.revisar(T0 + 60 * M, true)).toBeNull();
    expect(m.segundos(T0 + 60 * M)).toBe(0);
  });

  it("empezar la comida cierra el tramo abierto; al volver el suelo es el fin de la comida", () => {
    const m = nuevo();
    m.revisar(T0 + 6 * M, true);          // abierto desde T0
    m.descanso(true, T0 + 8 * M);         // 8 min inactivo
    m.descanso(false, T0 + 38 * M);
    m.escritorio(T0 + 40 * M, { idle: true, idleSinceMs: T0 + 5 * M }); // el escritorio no sabe de comidas
    expect(m.abiertoDesdeMs).toBe(T0 + 38 * M);
    expect(m.segundos(T0 + 40 * M)).toBe(8 * 60 + 2 * 60);
  });
});

describe("escritorio nuevo y filas", () => {
  it("copia el estado del escritorio y lo cierra cuando deja de estar inactivo", () => {
    const m = nuevo();
    m.escritorio(T0 + 10 * M, { idle: true, idleSinceMs: T0 + 4 * M });
    expect(m.segundos(T0 + 10 * M)).toBe(6 * 60);
    m.escritorio(T0 + 11 * M, { idle: false });
    expect(m.segundos(T0 + 30 * M)).toBe(7 * 60);
  });

  it("un tramo del escritorio que empezó antes de esta fila empieza en la fila", () => {
    const m = nuevo();
    m.reiniciar(T0 + 20 * M);
    m.escritorio(T0 + 25 * M, { idle: true, idleSinceMs: T0 + 2 * M });
    expect(m.abiertoDesdeMs).toBe(T0 + 20 * M);
  });

  it("reiniciar con base (recarga) conserva lo medido y no lo vuelve a sumar", () => {
    const m = nuevo();
    m.reiniciar(T0 + 10 * M, 420);
    expect(m.segundos(T0 + 12 * M)).toBe(420);
    m.revisar(T0 + 16 * M, true); // abierto desde +10 (la recarga cuenta como actividad)
    expect(m.segundos(T0 + 16 * M)).toBe(420 + 6 * 60);
  });

  it("adoptar una fila del navegador desde su último latido: la pestaña cerrada es inactividad, y a los 30 min autoparo ahí", () => {
    const m = nuevo();
    m.reiniciar(T0 + 60 * M, 0, T0 + 10 * M); // último latido +10, se reabre a +60
    expect(m.revisar(T0 + 60 * M, true)?.desdeMs).toBe(T0 + 10 * M);
  });

  it("fila nueva en plena comida: la comida sigue, sin tramo ni autoparo", () => {
    const m = nuevo();
    m.descanso(true, T0);
    m.reiniciar(T0 + 10 * M, 0, T0 + 10 * M);
    m.descanso(true, T0 + 10 * M); // lo que hace la pantalla al continuar en otra fila
    m.bloqueo(T0 + 11 * M);
    expect(m.revisar(T0 + 60 * M, true)).toBeNull();
    expect(m.segundos(T0 + 60 * M)).toBe(0);
  });

  it("un reloj que va hacia atrás no da segundos negativos", () => {
    const m = nuevo();
    m.bloqueo(T0 + 10 * M);
    expect(m.segundos(T0 + 5 * M)).toBe(0);
    m.actividad(T0 + 5 * M); // anterior al tramo: no lo cierra en negativo
    expect(m.segundos(T0 + 11 * M)).toBe(60);
  });
});

describe("lo que se paga", () => {
  it("resta comida, descanso e inactividad, y nunca baja de cero", () => {
    expect(segundosPagados({ transcurridoSeg: 3600, comidaSeg: 600, descansoSeg: 300, inactivoSeg: 900 })).toBe(1800);
    expect(segundosPagados({ transcurridoSeg: 100, comidaSeg: 0, descansoSeg: 0, inactivoSeg: 500 })).toBe(0);
  });
  it("el navegador solo mide inactividad a quien cronometra, no a quien ficha entrada/salida", () => {
    expect(inactividadEnNavegador("activity")).toBe(true);
    expect(inactividadEnNavegador("inout")).toBe(false);
  });
});

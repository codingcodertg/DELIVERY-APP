import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { accionDeEnergia, GRACIA_DE_ENERGIA_MS, HUECO_DORMIDO_MS, SE_VA, suenoEntreTicks, VUELVE } from "./pausa-de-energia";

/**
 * D-510 · Un parpadeo de energía no termina la jornada.
 *
 * El caso que se mide primero es el real: los dos cortes del 2026-10-10 en la laptop del dueño,
 * de nueve y de seis segundos, que costaron 16 y 31 minutos sin grabar.
 */

const leer = (r: string) => readFileSync(r, "utf8").split("\r\n").join("\n");
const T0 = Date.UTC(2026, 9, 10, 16, 16, 39); // el bloqueo medido, 11:16:39 hora local

describe("los dos cortes medidos el 2026-10-10", () => {
  it("nueve segundos bloqueado: la misma sesión sigue, y esos nueve no se pagan", () => {
    const pausa = accionDeEnergia({ evento: "lock-screen", ahoraMs: T0, pausadoDesdeMs: null, corriendo: true });
    expect(pausa).toEqual({ tipo: "pausa", desdeMs: T0 });

    const vuelta = accionDeEnergia({
      evento: "unlock-screen", ahoraMs: T0 + 9_000, pausadoDesdeMs: T0, corriendo: true,
    });
    expect(vuelta).toEqual({ tipo: "sigue", fueraSegundos: 9 });
  });

  it("seis segundos: lo mismo — no es que nueve pasen por poco", () => {
    expect(accionDeEnergia({ evento: "lock-screen", ahoraMs: T0, pausadoDesdeMs: T0 - 6_000, corriendo: true }))
      .toEqual({ tipo: "nada" }); // ya había pausa abierta: no se reinicia el reloj
    expect(accionDeEnergia({ evento: "resume", ahoraMs: T0, pausadoDesdeMs: T0 - 6_000, corriendo: true }))
      .toEqual({ tipo: "sigue", fueraSegundos: 6 });
  });
});

describe("dónde está la raya", () => {
  it("justo en la gracia sigue; un milisegundo más abre fila nueva", () => {
    const en = accionDeEnergia({ evento: "resume", ahoraMs: T0 + GRACIA_DE_ENERGIA_MS, pausadoDesdeMs: T0, corriendo: true });
    const pasado = accionDeEnergia({ evento: "resume", ahoraMs: T0 + GRACIA_DE_ENERGIA_MS + 1, pausadoDesdeMs: T0, corriendo: true });
    expect([en.tipo, pasado.tipo]).toEqual(["sigue", "fila-nueva"]);
  });

  it("una suspensión de tres horas abre fila nueva y declara las tres horas como tiempo fuera", () => {
    // Esto es lo que evita que el cierre pague el sueño: al volver de un `suspend` el reloj de
    // pared ha saltado, y `netSeconds` resta inactividad de `durationSeconds`.
    const tresHoras = 3 * 60 * 60_000;
    expect(accionDeEnergia({ evento: "resume", ahoraMs: T0 + tresHoras, pausadoDesdeMs: T0, corriendo: true }))
      .toEqual({ tipo: "fila-nueva", fueraSegundos: 10_800 });
  });
});

describe("lo que no debe pasar", () => {
  it("sin cronómetro corriendo no se pausa ni se para, con ningún aviso", () => {
    // Cada aviso con la pausa en el estado que NO lo atajaría por otro camino: los de «se va» sin
    // pausa abierta (con una abierta devuelven "nada" igual, y entonces la prueba no mediría la
    // guarda de `corriendo`), y los de «vuelve» con una abierta.
    for (const evento of SE_VA) {
      expect([evento, accionDeEnergia({ evento, ahoraMs: T0, pausadoDesdeMs: null, corriendo: false }).tipo])
        .toEqual([evento, "nada"]);
    }
    for (const evento of VUELVE) {
      expect([evento, accionDeEnergia({ evento, ahoraMs: T0 + 9_000, pausadoDesdeMs: T0, corriendo: false }).tipo])
        .toEqual([evento, "nada"]);
    }
  });

  it("un `resume` sin pausa abierta no inventa tiempo fuera ni para la jornada", () => {
    for (const evento of VUELVE) {
      expect([evento, accionDeEnergia({ evento, ahoraMs: T0, pausadoDesdeMs: null, corriendo: true }).tipo])
        .toEqual([evento, "nada"]);
    }
  });

  it("el reloj hacia atrás no resta tiempo pagado ni dispara el cierre", () => {
    // Esta máquina registró hoy un cambio de hora del sistema (Kernel-General 1).
    expect(accionDeEnergia({ evento: "resume", ahoraMs: T0 - 60_000, pausadoDesdeMs: T0, corriendo: true }))
      .toEqual({ tipo: "sigue", fueraSegundos: 0 });
  });

  it("un aviso que no es de energía no toca el cronómetro", () => {
    for (const evento of ["on-battery", "shutdown", "", "LOCK-SCREEN"]) {
      expect([evento, accionDeEnergia({ evento, ahoraMs: T0 + 9_000, pausadoDesdeMs: T0, corriendo: true }).tipo])
        .toEqual([evento, "nada"]);
    }
  });
});

describe("2026-11-05: despertar ya no para el reloj", () => {
  // Kernel-Power 506/507 en la laptop del dueño, hora de Chicago.
  const dia = (h: number, m: number, sec: number) => Date.UTC(2026, 10, 5, h + 6, m, sec);

  it("standby 14:20:52–14:27:04: sigue en fila nueva, no para", () => {
    const a = accionDeEnergia({ evento: "resume", ahoraMs: dia(14, 27, 4), pausadoDesdeMs: dia(14, 20, 52), corriendo: true });
    expect(a).toEqual({ tipo: "fila-nueva", fueraSegundos: 372 });
  });

  it("standby 16:32:55–18:09:19: sigue en fila nueva, y ninguna acción es «para»", () => {
    const a = accionDeEnergia({ evento: "resume", ahoraMs: dia(18, 9, 19), pausadoDesdeMs: dia(16, 32, 55), corriendo: true });
    expect(a.tipo).toBe("fila-nueva");
    for (const evento of [...SE_VA, ...VUELVE]) {
      for (const fuera of [0, 1_000, GRACIA_DE_ENERGIA_MS + 1, 10 * 60 * 60_000]) {
        const r = accionDeEnergia({ evento, ahoraMs: T0 + fuera, pausadoDesdeMs: T0, corriendo: true });
        expect(r.tipo).not.toBe("para");
      }
    }
  });
});

describe("la pantalla lo usa, y ya no para a la primera", () => {
  it("el cronómetro decide con la función probada y suma el tiempo fuera a inactividad", () => {
    const p = leer("src/components/timetracker/Cronometro.tsx");
    expect(p).toContain("accionDeEnergia(");
    expect(p).not.toContain('if (reason !== "suspend" && reason !== "lock-screen") return;');
    const i = p.indexOf("accionDeEnergia(");
    const tramo = p.slice(i, i + 2600);
    expect(tramo).toContain('if (accion.tipo === "sigue") {');
    // 2026-12-13 (inactividad.ts): el bloqueo abre un tramo inactivo y la vuelta ya no suma aparte (contaría dos veces).
    // 2026-12-13: para los no remotos sigue igual; los remotos van por el autoparo de 30 min (inactividad.ts).
    expect(tramo).toContain("idleRef.current += accion.fueraSegundos;");
    expect(tramo).toContain("if (autoparoActivoRef.current) {");
    // Lo que se arregló el 2026-11-05: el camino largo continúa, no para.
    expect(tramo).toContain("continuarTrasDormirRef.current(accion.fueraSegundos, paradoEnMs ?? undefined)");
    expect(tramo).not.toContain("stopRef.current()");
  });

  it("el tick corta el sueño por su cuenta (el aviso del sistema puede llegar tarde o no llegar)", () => {
    const p = leer("src/components/timetracker/Cronometro.tsx");
    const i = p.indexOf("const sueno = suenoDesdeUltimoTick(ahora);");
    expect(i).toBeGreaterThan(0);
    const tramo = p.slice(i, i + 900);
    expect(tramo).toContain("void cortarPorSueno(sueno.ultimoLatidoMs, sueno.fueraMs);");
    expect(tramo).toContain("lastTickRef.current = ahora;");
    // El INSERT pendiente guarda el corte en el propio pendiente: un reintento no vuelve a mirar el reloj.
    const j = p.indexOf("if (p.hastaMs == null) {");
    expect(j).toBeGreaterThan(0);
    expect(p.slice(j, j + 300)).toContain("p.hastaMs = s.ultimoLatidoMs;");
  });

  it("la continuación tras dormir arranca AHORA (el sueño no se paga) y se avisa en pantalla y en el sistema", () => {
    const p = leer("src/components/timetracker/Cronometro.tsx");
    const i = p.indexOf("function continuarTrasDormir(");
    const f = p.slice(i, i + 1900);
    expect(f).toContain("continuarEnFilaNueva(true)");
    expect(f).toContain("avisoDeSistema(");
    expect(f).toContain("marcarSinGuardar(");
    expect(p).toContain("continuo: continuoRef.current && !desdeAhora");
  });

  it("un paro automático deja un aviso fijo hasta el próximo Start", () => {
    const p = leer("src/components/timetracker/Cronometro.tsx");
    expect(p).toContain("setParadoSolo(Date.now())");
    expect(p).toContain('t("track.stoppedAuto"');
    const s = p.indexOf("async function start()");
    expect(p.slice(s, s + 1200)).toContain("setParadoSolo(null)");
  });
});

// ---- Sueño entre ticks (2026-11-13) --------------------------------------------------------


describe("suenoEntreTicks · el reloj no cuenta el sueño aunque el aviso llegue tarde", () => {
  const t0 = Date.UTC(2026, 10, 13, 0, 0, 0);
  const s = (n: number) => n * 1000;

  it("un tick normal (1 s) no es sueño", () => {
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + s(1) })).toBeNull();
  });

  it("el hueco de 2 min de escritura en lote (D-1004) cuenta como antes", () => {
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + s(120) })).toBeNull();
  });

  it("una pestaña estrangulada (un tick por minuto) cuenta como antes", () => {
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + s(60) })).toBeNull();
  });

  it("una caída de red de 4 min, con el reloj vivo, cuenta", () => {
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + s(4 * 60) })).toBeNull();
  });

  it("justo en el umbral todavía cuenta; un ms más ya es sueño", () => {
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + HUECO_DORMIDO_MS })).toBeNull();
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + HUECO_DORMIDO_MS + 1 })).not.toBeNull();
  });

  it("8 h de sueño: se corta en el último tick vivo y no suma nada del hueco", () => {
    const eight = s(8 * 3600 + 25 * 60);
    const r = suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + eight });
    expect(r).toEqual({ ultimoLatidoMs: t0, fueraMs: eight });
  });

  it("el reloj que retrocede no es sueño y no produce tiempo negativo", () => {
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 - s(3600) })).toBeNull();
  });

  it("el primer tick (sin anterior) no es sueño", () => {
    expect(suenoEntreTicks({ prevMs: null, ahoraMs: t0 })).toBeNull();
  });

  it("el umbral se puede fijar", () => {
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + s(90), umbralMs: s(60) })).not.toBeNull();
  });
});

/**
 * D-1138 · El corte de las 18:30 no es del remoto, y el reloj del navegador sigue tras un salto que la base corta.
 *
 * Solicitud de ayuda de un vendedor remoto (Safari): «The timer keeps stopping randomly». Dos causas medidas en sus
 * filas: el corte diario le paraba el reloj a los ~30 s de arrancar después de las 18:30 (15 de 16 sesiones de medio
 * minuto), y la guarda de la migración 305 cerró una fila tras 16 min sin latido y el reloj web no siguió.
 */
describe("D-1138: corte solo para presenciales; el navegador corta en el salto de la 305 y sigue", () => {
  it("el umbral del navegador es el salto que la base ya no acepta (305), no los cinco minutos del escritorio", async () => {
    const { SALTO_QUE_CORTA_LA_BASE_MS } = await import("./pausa-de-energia");
    const sql = leer("supabase/migrations/305_timetracker_salto_de_latido.sql");
    expect(sql).toContain(`NEW.end_ms - OLD.end_ms > ${SALTO_QUE_CORTA_LA_BASE_MS}`);
    expect(SALTO_QUE_CORTA_LA_BASE_MS).toBeGreaterThan(HUECO_DORMIDO_MS);
  });

  it("una pestaña estrangulada (un minuto, diez minutos) no corta; pasado el salto de la base, sí, en el último tick", async () => {
    const { SALTO_QUE_CORTA_LA_BASE_MS: umbralMs } = await import("./pausa-de-energia");
    const t0 = Date.UTC(2026, 10, 23, 1, 18, 20);
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + 60_000, umbralMs })).toBeNull();
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + 10 * 60_000, umbralMs })).toBeNull();
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + 17 * 60_000, umbralMs })).toEqual({ ultimoLatidoMs: t0, fueraMs: 17 * 60_000 });
  });

  it("el cronómetro: al remoto el corte ni le avisa ni le para, y el navegador ya NO corta por hueco (372)", () => {
    const p = leer("src/components/timetracker/Cronometro.tsx");
    expect(p).toContain('const corteNoAplica = effWorkerType(me) === "remote";');
    const mirar = p.slice(p.indexOf("const mirar = () => {"), p.indexOf("const id = setInterval(mirar, 30_000);"));
    // Lo primero que hace: antes de avisar («cerca») y antes de parar.
    expect(mirar.indexOf("if (corteNoAplica) return;")).toBeGreaterThan(-1);
    expect(mirar.indexOf("if (corteNoAplica) return;")).toBeLessThan(mirar.indexOf("setCerca(true)"));
    expect(p).toContain("}, [notify, t, exentoDelCorte, corteNoAplica]);");
    // 372 (2026-12-02): el cronómetro web cuenta del Start al Stop; el corte por hueco es solo del escritorio.
    const sueno = p.slice(p.indexOf("function suenoDesdeUltimoTick("), p.indexOf("async function cortarPorSueno("));
    // 2026-12-13: al remoto (autoparo) el umbral sube a 15 min; a los demás, el de siempre.
    expect(sueno).toContain("if (isDesktop()) return suenoEntreTicks({ prevMs: lastTickRef.current, ahoraMs: ahora, umbralMs: autoparoActivoRef.current ? umbralSuenoAutoparoMs(limitesInactividad().autoparoSeg) : undefined });");
    expect(sueno).not.toContain("umbralMs: SALTO_QUE_CORTA_LA_BASE_MS");
    expect(sueno).toContain("return null;");
  });
});

describe("399: sueño de 15 a 30 min con autoparo", () => {
  it("el umbral del autoparo es 30 min y queda bajo lo que la base tolera", async () => {
    const { umbralSuenoAutoparoMs, SALTO_QUE_CORTA_LA_BASE_AUTOPARO_MS } = await import("./pausa-de-energia");
    expect(umbralSuenoAutoparoMs(1800)).toBe(30 * 60_000);
    expect(umbralSuenoAutoparoMs(0)).toBe(30 * 60_000);
    expect(umbralSuenoAutoparoMs(999_999)).toBe(SALTO_QUE_CORTA_LA_BASE_AUTOPARO_MS - 6 * 60_000);
    const t0 = 1_000_000;
    const umbralMs = umbralSuenoAutoparoMs(1800);
    // 20 min dormido: no hay corte, se paga en la misma fila.
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + 20 * 60_000, umbralMs })).toBeNull();
    // 31 min: corte en el último latido (el tick lo convierte en autoparo).
    expect(suenoEntreTicks({ prevMs: t0, ahoraMs: t0 + 31 * 60_000, umbralMs })).toEqual({ ultimoLatidoMs: t0, fueraMs: 31 * 60_000 });
  });
  it("la migración 399 tolera 36 min solo para la lista de autoparo", async () => {
    const { AUTOPARO_EMPLOYEE_UIDS } = await import("./inactividad");
    const { SALTO_QUE_CORTA_LA_BASE_AUTOPARO_MS } = await import("./pausa-de-energia");
    const sql = readFileSync("supabase/migrations/399_tt_sueno_autoparo_30min.sql", "utf8");
    expect(sql).toContain(String(SALTO_QUE_CORTA_LA_BASE_AUTOPARO_MS));
    for (const uid of AUTOPARO_EMPLOYEE_UIDS) expect(sql).toContain(uid);
    expect(sql).toContain("else 960000");
  });
});

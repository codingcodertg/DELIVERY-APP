import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  aplaza, APLAZO_MS, decide, estaAplazada, leeSalida, puedeSalir, puedeVenirDePlay, rutaEnLaCola, trabajoEnCurso,
  TURNO_OLVIDADO_MS, URL_DE_PLAY, viaDeActualizacion, type EntradaDeExigencia, type SenalesDeTrabajo,
} from "./actualizacion-obligatoria";
import { ACTUALIZACION_DE_PLAY } from "./app-versions";

const UA = (v: number, play = true) => `Mozilla/5.0 (Linux; Android 14) RDZDeliveries/${v}${play ? " RDZPlay" : ""}`;
const CHROME = "Mozilla/5.0 (Linux; Android 14) Chrome/140";
const AHORA = Date.parse("2026-12-21T18:00:00Z");

const via = (x: Partial<EntradaDeExigencia>) =>
  viaDeActualizacion({ userAgent: UA(17), conRed: true, servidor: { minima: 18, exigir: true }, play: null, ...x });

describe("a quién se le pide actualizar", () => {
  it("la 17 de Play por debajo de la mínima, por la tienda", () => {
    expect(via({})).toBe("tienda");
    expect(via({ servidor: { minima: 17, exigir: true } })).toBeNull();
  });
  it("de la 18 en adelante manda Play, no la mínima del servidor", () => {
    expect(via({ userAgent: UA(18), play: "disponible", servidor: { minima: 0, exigir: true } })).toBe("nativa");
    expect(via({ userAgent: UA(18), play: "en_progreso" })).toBe("nativa");
  });
  it("bucle: el servidor pide la 19 y Play dice que no hay nada → no se exige", () => {
    for (const play of ["ninguna", "error", "no_es_play", null] as const) {
      expect(via({ userAgent: UA(18), servidor: { minima: 19, exigir: true }, play })).toBeNull();
    }
  });
  it("la 16 no dice de dónde vino: solo aviso", () => {
    expect(via({ userAgent: UA(16, false) })).toBe("solo_aviso");
  });
  it("una APK puesta a mano, un navegador o el escritorio: nada", () => {
    for (const userAgent of [UA(14, false), UA(17, false), CHROME, "RTGHub/1.6.6", "", null]) expect(via({ userAgent })).toBeNull();
    expect(via({ userAgent: UA(18, false), play: "no_es_play" })).toBeNull();
    expect(puedeVenirDePlay(CHROME)).toBe(false);
    expect(puedeVenirDePlay(UA(14, false))).toBe(false);
  });
  it("sin red, o si el servidor no contesta o no manda el dato: nada", () => {
    for (const userAgent of [UA(16, false), UA(17), UA(18)]) {
      const play = "disponible" as const;
      expect(via({ userAgent, play, conRed: false })).toBeNull();
      expect(via({ userAgent, play, servidor: null })).toBeNull();
      expect(via({ userAgent, play, servidor: undefined })).toBeNull();
    }
    expect(via({ servidor: { minima: NaN, exigir: true } })).toBeNull();
  });
  it("el freno de emergencia suelta a todos", () => {
    const servidor = { minima: 18, exigir: false };
    expect(via({ servidor })).toBeNull();
    expect(via({ userAgent: UA(18), play: "disponible", servidor })).toBeNull();
  });
  it("tal como se fusiona, a las instalaciones de hoy no se les pide nada", () => {
    expect(ACTUALIZACION_DE_PLAY.minima).toBe(0);
    for (const userAgent of [UA(14, false), UA(16, false), UA(17)]) expect(via({ userAgent, servidor: ACTUALIZACION_DE_PLAY })).toBeNull();
  });
});

describe("bloquear, avisar o nada", () => {
  it("libre → bloquea", () => {
    expect(decide("tienda", "libre", false)).toEqual({ tipo: "bloquea", via: "tienda" });
    expect(decide("nativa", "libre", false)).toEqual({ tipo: "bloquea", via: "nativa" });
  });
  it("con trabajo en curso, o sin saberlo, no se bloquea: franja fija, y dice cuál de los motivos es", () => {
    for (const t of ["ruta", "sin_guardar", "subiendo", "desconocido"] as const) {
      expect(decide("nativa", t, false)).toEqual({ tipo: "aviso", via: "nativa", porque: t });
    }
  });
  it("antes de mirar el trabajo no se enseña nada; aplazada, franja; la 16 nunca bloquea", () => {
    expect(decide("nativa", null, false)).toEqual({ tipo: "nada" });
    expect(decide(null, "libre", false)).toEqual({ tipo: "nada" });
    expect(decide("tienda", "libre", true)).toMatchObject({ tipo: "aviso", porque: "aplazada" });
    expect(decide("solo_aviso", "libre", false)).toMatchObject({ tipo: "aviso", porque: "sin_marca" });
  });
});

const hace = (ms: number) => new Date(AHORA - ms).toISOString();
const trabajo = (x: Partial<SenalesDeTrabajo>) => trabajoEnCurso({
  sinGuardar: false, escriturasEnVuelo: 0, rutaEnCola: false, gpsActivo: false,
  base: { conSesion: true, turnoDesde: null, cargadas: 0 }, ahora: AHORA, ...x,
});

describe("trabajo en curso", () => {
  it("sin nada: libre", () => { expect(trabajo({})).toBe("libre"); });
  it("turno abierto u orden cargada: en ruta", () => {
    expect(trabajo({ base: { conSesion: true, turnoDesde: hace(3_600_000), cargadas: 0 } })).toBe("ruta");
    expect(trabajo({ base: { conSesion: true, turnoDesde: null, cargadas: 1 } })).toBe("ruta");
  });
  it("un turno olvidado desde ayer no cuenta, salvo que lleve algo cargado", () => {
    const turnoDesde = hace(TURNO_OLVIDADO_MS + 1);
    expect(trabajo({ base: { conSesion: true, turnoDesde, cargadas: 0 } })).toBe("libre");
    expect(trabajo({ base: { conSesion: true, turnoDesde, cargadas: 1 } })).toBe("ruta");
  });
  it("un formulario, una firma o una foto subiendo: se perdería", () => {
    expect(trabajo({ sinGuardar: true })).toBe("sin_guardar");
    expect(trabajo({ escriturasEnVuelo: 1 })).toBe("subiendo");
  });
  it("una entrada o una recogida marcadas sin señal: en ruta, aunque la base no lo sepa o no conteste", () => {
    expect(trabajo({ rutaEnCola: true })).toBe("ruta");
    expect(trabajo({ rutaEnCola: true, base: null })).toBe("ruta");
  });
  it("de las colas solo cuenta estar en ruta: lo último que se marcó, y no de hace días", () => {
    const op = (kind: "in" | "out", ms: number) => ({ kind, at: hace(ms) });
    const hito = (deliveryId: string, stage: "picked_up" | "delivered", ms: number) => ({ deliveryId, stage, at: hace(ms) });
    expect(rutaEnLaCola([], [], AHORA)).toBe(false);
    expect(rutaEnLaCola([op("in", 5_000)], [], AHORA)).toBe(true);
    expect(rutaEnLaCola([op("out", 1_000), op("in", 5_000)], [], AHORA)).toBe(false);
    expect(rutaEnLaCola([op("in", TURNO_OLVIDADO_MS)], [], AHORA)).toBe(false);
    expect(rutaEnLaCola([], [hito("a", "picked_up", 5_000)], AHORA)).toBe(true);
    expect(rutaEnLaCola([], [hito("a", "delivered", 1_000), hito("a", "picked_up", 5_000)], AHORA)).toBe(false);
    expect(rutaEnLaCola([], [hito("b", "picked_up", 9_000), hito("a", "delivered", 1_000)], AHORA)).toBe(true);
  });
  it("si la base no contesta, no se sabe", () => { expect(trabajo({ base: null })).toBe("desconocido"); });
  it("sesión caducada a media ruta: el GPS en marcha dice que sigue trabajando", () => {
    const base = { conSesion: false, turnoDesde: null, cargadas: 0 };
    expect(trabajo({ base, gpsActivo: true })).toBe("ruta");
    expect(trabajo({ base })).toBe("libre");
  });
});

describe("la salida", () => {
  it("dos intentos sin éxito la ofrecen; aplazar dura cuatro horas y luego se pide entera otra vez", () => {
    let s = leeSalida(null, 18);
    expect(puedeSalir(s)).toBe(false);
    s = { ...s, intentos: 1 };
    expect(puedeSalir(s)).toBe(false);
    s = { ...s, intentos: 2 };
    expect(puedeSalir(s)).toBe(true);
    s = aplaza(s, AHORA);
    expect(puedeSalir(s)).toBe(false);
    expect(estaAplazada(s, AHORA + APLAZO_MS - 1)).toBe(true);
    expect(estaAplazada(s, AHORA + APLAZO_MS)).toBe(false);
  });
  it("otra versión empieza de cero; un guardado roto o un reloj cambiado no aplazan", () => {
    const s = aplaza({ para: 18, intentos: 2, hasta: 0 }, AHORA);
    expect(leeSalida(JSON.stringify(s), 18)).toEqual(s);
    expect(leeSalida(JSON.stringify(s), 19)).toEqual({ para: 19, intentos: 0, hasta: 0 });
    for (const roto of ["{", "null", "3", '{"para":18}']) expect(leeSalida(roto, 18).hasta).toBe(0);
    expect(estaAplazada({ ...s, hasta: AHORA + 10 * APLAZO_MS }, AHORA)).toBe(false);
  });
});

describe("escrituras en vuelo", () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.unstubAllGlobals(); });
  it("cuenta lo que escribe hasta que contesta o falla; leer no cuenta", async () => {
    const esperas: Array<{ ok: () => void; mal: () => void }> = [];
    const original = () => new Promise<Response>((ok, mal) => { esperas.push({ ok: () => ok(new Response("")), mal: () => mal(new Error("x")) }); });
    const w = { fetch: original as typeof fetch, location: { href: "https://x.test/" }, addEventListener: () => {} };
    vi.stubGlobal("window", w);
    const { escriturasEnVuelo, instalarRastreoDeRed } = await import("./fallas/cliente");
    instalarRastreoDeRed();
    const a = w.fetch("/api/a", { method: "POST" });
    const b = w.fetch("/api/b", { method: "PUT" }).catch(() => "falló");
    void w.fetch("/api/c");
    expect(escriturasEnVuelo()).toBe(2);
    esperas[0].ok(); await a;
    expect(escriturasEnVuelo()).toBe(1);
    esperas[1].mal(); await b;
    expect(escriturasEnVuelo()).toBe(0);
  });
});

describe("el cableado con la app Android", () => {
  const java = (f: string) => readFileSync(`mobile/android/app/src/main/java/net/rdztilegroup/deliveries/${f}.java`, "utf8");
  it("el plugin está registrado, la librería puesta y la dirección es la de este paquete", () => {
    expect(java("MainActivity")).toContain("registerPlugin(PlayUpdatePlugin.class)");
    expect(java("PlayUpdatePlugin")).toContain('@CapacitorPlugin(name = "PlayUpdate")');
    const gradle = readFileSync("mobile/android/app/build.gradle", "utf8");
    expect(gradle).toContain("com.google.android.play:app-update:");
    expect(URL_DE_PLAY).toContain(`id=${/applicationId "([^"]+)"/.exec(gradle)?.[1]}`);
  });
  it("Android nunca abre la pantalla de Play por su cuenta al volver al frente: solo avisa a la página", () => {
    const resume = java("PlayUpdatePlugin").split("void handleOnResume()")[1].split("@PluginMethod")[0];
    expect(resume).toContain('notifyListeners("resumed"');
    expect(resume).not.toMatch(/abre\(|startUpdateFlow/);
  });
  it("el botón de la franja no vuelve a decidir si toca: abre Play", () => {
    const tsx = readFileSync("src/components/ActualizacionDePlay.tsx", "utf8");
    expect(tsx).toMatch(/if \(!yaDecidio\) \{\s+const d = await evalua\(\);/);
    expect(tsx).toContain("if (pierde) setPregunta(true); else void abrePlay(true);");
  });
  it("el enlace a Play no lleva target: _blank no pasa por launchIntent", () => {
    const tsx = readFileSync("src/components/ActualizacionDePlay.tsx", "utf8");
    expect(tsx).toContain("href={URL_DE_PLAY}");
    expect(tsx.replace(/^\s*\/\/.*$/gm, "")).not.toContain("target=");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Un turno marcado sin señal lo sube la página; cuando llega al servidor, la subida pasa a Android (`useLiveLocation`). Corre el
// hook de verdad con un React mínimo y un Android de mentira. Puntos inventados.
type Hook = { v?: unknown; deps?: unknown[]; fin?: void | (() => void) };
const ganchos: Hook[] = []; let i = 0, efectos: (() => void)[] = [];
const cambio = (a?: unknown[], b?: unknown[]) => !a || !b || a.some((x, k) => !Object.is(x, b[k]));
vi.mock("react", () => ({
  useState: (v: unknown) => { const h = (ganchos[i++] ??= { v }); return [h.v, (n: unknown) => { h.v = n; }]; },
  useRef: (v: unknown) => (ganchos[i++] ??= { v: { current: v } }).v,
  useEffect: (f: () => void | (() => void), deps: unknown[]) => {
    const k = i++, antes = ganchos[k];
    if (antes && !cambio(antes.deps, deps)) return;
    const h: Hook = (ganchos[k] = { deps }); efectos.push(() => { antes?.fin?.(); h.fin = f(); });
  },
}));
const subidos: string[] = []; let sube = async () => true;
vi.mock("@/lib/data-provider", () => ({ useData: () => ({ pushLocation: async (f: { recorded_at: string }) => { subidos.push(f.recorded_at); return sube(); } }) }));
import { useLiveLocation as elGancho } from "./useLiveLocation";

const T0 = Date.parse("2026-12-16T18:00:00Z"); // mediodía en Texas
type Punto = { latitude: number; longitude: number; accuracy: number; time: number };
let alMoverse: ((p: Punto) => void) | null, vigilantes: string[], directo: string | null, reloj: string | null, conSenal: boolean, rechaza: boolean, tarda: { vigilante: number; reloj: number; llave: number; directo: number };
const espera = (ms: number) => (ms ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
const pinta = (activo: boolean, sinRed: boolean) => { i = 0; efectos = []; elGancho(activo, sinRed); for (const e of efectos) e(); };
const pasa = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let n = 0;
/** El camión se mueve ~110 m; el punto se capturó hace `haceS` segundos. */
const punto = (haceS = 0) => { const time = Date.now() - haceS * 1000; alMoverse!({ latitude: 30 + ++n * 0.001, longitude: -90, accuracy: 5, time }); return new Date(time).toISOString(); };

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(T0);
  ganchos.length = 0; subidos.length = 0; sube = async () => true; alMoverse = null; vigilantes = []; directo = reloj = null; conSenal = true; rechaza = false; tarda = { vigilante: 0, reloj: 0, llave: 0, directo: 0 };
  const nada = () => {};
  const BatteryGuard = {
    addListener: async () => ({ remove: nada }),
    startDirectUpload: async (o: { watcherId: string }) => { if (rechaza) throw new Error("no"); directo = o.watcherId; await espera(tarda.directo); return { started: true }; }, stopDirectUpload: async () => { directo = null; return { stopped: true }; },
    startTimedPositions: async (o: { watcherId: string }) => { await espera(tarda.reloj); reloj = o.watcherId; return { started: true }; }, stopTimedPositions: async () => { reloj = null; return { stopped: true }; },
  };
  const BackgroundGeolocation = {
    addWatcher: async (_: unknown, cb: (p: Punto) => void) => { await espera(tarda.vigilante); vigilantes.push("w1"); alMoverse = cb; return "w1"; },
    removeWatcher: async ({ id }: { id: string }) => { vigilantes = vigilantes.filter((x) => x !== id); },
  };
  const oye = { addEventListener: nada, removeEventListener: nada };
  vi.stubGlobal("window", { ...oye, location: { origin: "http://x" }, Capacitor: { isNativePlatform: () => true, Plugins: { BatteryGuard, BackgroundGeolocation } } });
  vi.stubGlobal("document", { ...oye, hidden: false }); vi.stubGlobal("navigator", {});
  vi.stubGlobal("fetch", async () => { await espera(tarda.llave); if (!conSenal) throw new Error("sin red"); return { ok: true, json: async () => ({ token: "t" }) }; });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const SOLO_ANDROID = { directo: "w1", reloj: null, vigilantes: ["w1"] };
const estado = () => ({ directo, reloj, vigilantes });

describe("la entrada marcada sin señal llega al servidor: Android sigue solo", () => {
  it("la página ya estaba subiendo: se pasa sin repetir ni perder nada, y al terminar se apaga todo", async () => {
    pinta(true, true); await pasa(1000);
    expect(estado()).toEqual({ directo: null, reloj: "w1", vigilantes: ["w1"] }); // Android sabe cuál quitar en el corte
    const antes = [punto()]; await pasa(10_000); antes.push(punto()); await pasa(10_000);
    tarda.llave = 10_000; pinta(true, false); await pasa(1000);
    antes.push(punto()); // mientras llega la llave, todavía la página
    await pasa(9500);
    expect(estado()).toEqual(SOLO_ANDROID);
    await pasa(10_000); punto(); // de Android
    antes.push(punto(12)); // capturado antes de pasarle la subida, entregado después: Android no lo tiene
    await pasa(120_000);
    expect(subidos).toEqual(antes);
    pinta(false, false); await pasa(0);
    expect(estado()).toEqual({ directo: null, reloj: null, vigilantes: [] });
  });
  it("con un envío de la página a medias, lo que esperaba turno sale igual", async () => {
    pinta(true, true); await pasa(1000);
    sube = async () => { await espera(5000); return true; };
    const antes = [punto()]; await pasa(6); vi.setSystemTime(Date.now() + 5000); antes.push(punto());
    pinta(true, false); await pasa(100);
    expect(estado()).toEqual(SOLO_ANDROID);
    await pasa(20_000);
    expect(subidos).toEqual(antes);
  });
  it("llega antes de que arranque el vigilante: Android desde el principio, y la página no sube nada", async () => {
    tarda.vigilante = 3000; pinta(true, true); await pasa(1000); pinta(true, false); await pasa(3000);
    expect(estado()).toEqual(SOLO_ANDROID);
    punto(); await pasa(100);
    expect(subidos).toEqual([]);
  });
  it("llega mientras arranca el reloj: no se quedan los dos", async () => {
    tarda.reloj = 3000; pinta(true, true); await pasa(1000); pinta(true, false); await pasa(5000);
    expect(estado()).toEqual(SOLO_ANDROID);
  });
  it("sin llave al empezar: sube la página, y en un minuto se vuelve a intentar", async () => {
    conSenal = false; pinta(true, false); await pasa(1000);
    expect(estado()).toEqual({ directo: null, reloj: "w1", vigilantes: ["w1"] });
    conSenal = true; await pasa(61_000);
    expect(estado()).toEqual(SOLO_ANDROID);
  });
  it("una recarga a mitad del paso dejó encendido el reloj de la página anterior: al subir Android, se apaga", async () => {
    reloj = "w0"; pinta(true, false); await pasa(100);
    expect(estado()).toEqual(SOLO_ANDROID);
  });
  it("se apaga y se enciende mientras Android contesta: el cierre tardío de la primera vez no apaga la subida nueva", async () => {
    pinta(true, true); await pasa(1000);
    tarda.directo = 1000; pinta(true, false); await pasa(200);
    pinta(false, false); await pasa(0); pinta(true, false); await pasa(5000);
    expect(estado()).toEqual(SOLO_ANDROID);
    pinta(false, false); await pasa(0);
    expect(estado()).toEqual({ directo: null, reloj: null, vigilantes: [] });
  });
  it("se apaga mientras Android contesta y no se enciende: no queda nada", async () => {
    pinta(true, true); await pasa(1000);
    tarda.directo = 1000; pinta(true, false); await pasa(200); pinta(false, false); await pasa(5000);
    expect(estado()).toEqual({ directo: null, reloj: null, vigilantes: [] });
  });
  it("si Android rechaza la subida, no sigue una anterior a la vez que la página", async () => {
    directo = "w0"; rechaza = true; pinta(true, false); await pasa(100);
    expect(estado()).toEqual({ directo: null, reloj: "w1", vigilantes: ["w1"] });
  });
  it("mientras siga sin llegar, no se le pasa nada", async () => {
    pinta(true, true); await pasa(600_000);
    expect(directo).toBeNull();
  });
});

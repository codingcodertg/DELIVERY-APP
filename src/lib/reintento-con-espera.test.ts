import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  crearReintentador, esperaDeReintento, esReintentable, fallosDeLaCarga, unaALaVez,
  ESPERA_TOPE_MS, INTENTOS_MAX, SEPARACION_MIN_MS,
} from "./reintento-con-espera";

describe("esperaDeReintento", () => {
  it("se dobla en cada intento y no pasa del tope", () => {
    const sinAzar = () => 1;
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => esperaDeReintento(n, sinAzar))).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    expect(esperaDeReintento(50, sinAzar)).toBe(ESPERA_TOPE_MS);
  });
  it("el jitter queda entre la mitad y el total", () => {
    expect(esperaDeReintento(3, () => 0)).toBe(2000);
    expect(esperaDeReintento(3, () => 0.5)).toBe(3000);
  });
});

describe("esReintentable", () => {
  it.each([
    [{ status: 504, error: { message: "Gateway Timeout" } }, true],
    [{ status: 500, error: { code: "57014", message: "canceling statement due to statement timeout" } }, true],
    [{ status: 0, error: { message: "TypeError: Failed to fetch" } }, true],
    [{ error: { message: "AbortError" } }, true],
    [{ status: 429, error: { message: "too many" } }, true],
    [{ status: 400, error: { code: "42703", message: "column x does not exist" } }, false],
    [{ status: 403, error: { code: "42501", message: "permission denied" } }, false],
  ])("%j → %s", (r, esperado) => {
    expect(esReintentable(r)).toBe(esperado);
  });
  it("fallosDeLaCarga: null si todo bien; reintentable si alguno lo es", () => {
    expect(fallosDeLaCarga([{ data: [] }, { data: [], error: null }])).toBeNull();
    expect(fallosDeLaCarga([{ status: 403, error: { message: "x" } }])).toEqual({ reintentable: false });
    expect(fallosDeLaCarga([{ status: 403, error: { message: "x" } }, { status: 504, error: { message: "y" } }])).toEqual({ reintentable: true });
  });
});

describe("unaALaVez", () => {
  it("dos llamadas a la vez comparten la misma ejecución", async () => {
    let n = 0;
    let soltar!: () => void;
    const f = unaALaVez(() => { n++; return new Promise<void>((r) => { soltar = r; }); });
    const a = f(); const b = f();
    expect(a).toBe(b);
    soltar(); await a;
    void f();
    expect(n).toBe(2);
  });
});

describe("crearReintentador", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function montaje(opciones: { fallaHasta?: number; reintentable?: boolean } = {}) {
    let fallo: null | { reintentable: boolean } = { reintentable: opciones.reintentable ?? true };
    const llamadas: number[] = [];
    let t = 0;
    const r = crearReintentador({
      cargar: async () => {
        llamadas.push(Date.now());
        if (opciones.fallaHasta !== undefined && llamadas.length >= opciones.fallaHasta) fallo = null;
      },
      fallo: () => fallo,
      bloqueado: () => false,
      azar: () => 1,
      ahora: () => t,
    });
    return { r, llamadas, avanzaReloj: (ms: number) => { t += ms; }, ponFallo: (f: typeof fallo) => { fallo = f; } };
  }

  it("espera cada vez más y para en el tope de intentos", async () => {
    const { r, llamadas } = montaje();
    const inicio = Date.now();
    r.revisar();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(llamadas.length).toBe(INTENTOS_MAX);
    const separaciones = llamadas.map((x, i) => x - (i ? llamadas[i - 1] : inicio));
    expect(separaciones).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    r.parar();
  });

  it("al primer acierto deja de reintentar y la racha vuelve a cero", async () => {
    const { r, llamadas } = montaje({ fallaHasta: 3 });
    r.revisar();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(llamadas.length).toBe(3);
    expect(r.intentos).toBe(0);
  });

  it("un error que no se arregla reintentando (4xx) no se reintenta solo", async () => {
    const { r, llamadas } = montaje({ reintentable: false });
    r.revisar();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(llamadas.length).toBe(0);
  });

  it("revisar varias veces no arma varios temporizadores", async () => {
    const { r, llamadas } = montaje();
    r.revisar(); r.revisar(); r.revisar();
    await vi.advanceTimersByTimeAsync(1000);
    expect(llamadas.length).toBe(1);
    r.parar();
  });

  it("foco + red + pestaña a la vez: UN intento, y otro solo pasada la separación mínima", async () => {
    const { r, llamadas, avanzaReloj } = montaje();
    expect(r.nuevo()).toBe(true);
    expect(r.nuevo()).toBe(false);
    expect(r.nuevo()).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(llamadas.length).toBe(1);
    avanzaReloj(SEPARACION_MIN_MS);
    expect(r.nuevo()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(llamadas.length).toBe(2);
    r.parar();
  });

  it("sin fallo, volver a la ventana no carga nada", async () => {
    const { r, llamadas, ponFallo } = montaje();
    ponFallo(null);
    r.nuevo();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(llamadas.length).toBe(0);
  });
});

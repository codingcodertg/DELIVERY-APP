import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  crearColaDeCarga, crearReintentador, esperaDeReintento, esReintentable, fallosDeLaCarga,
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
    [{ status: 401, error: { message: "JWT expired" } }, true],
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

describe("crearColaDeCarga", () => {
  it("con una en vuelo, las llamadas siguientes comparten UNA carga que empieza después, con la fn más nueva", async () => {
    const cola = crearColaDeCarga();
    const orden: string[] = [];
    let soltar!: () => void;
    const lenta = () => { orden.push("a"); return new Promise<void>((r) => { soltar = r; }); };
    const p1 = cola.pedir(lenta);
    expect(cola.ocupada).toBe(true);
    const p2 = cola.pedir(async () => { orden.push("b"); });
    const p3 = cola.pedir(async () => { orden.push("c"); });
    expect(p2).toBe(p3);
    expect(orden).toEqual(["a"]);
    soltar(); await p1; await p2;
    expect(orden).toEqual(["a", "c"]);
    expect(cola.ocupada).toBe(false);
  });
  it("si la primera falla, la de la cola corre igual", async () => {
    const cola = crearColaDeCarga();
    let n = 0;
    const p1 = cola.pedir(async () => { throw new Error("x"); });
    const p2 = cola.pedir(async () => { n++; });
    await expect(p1).rejects.toThrow("x");
    await p2;
    expect(n).toBe(1);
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

  it("con una carga lenta en vuelo (8 s), el latido no arma intentos de más ni dobla la espera", async () => {
    let fallo: null | { reintentable: boolean } = { reintentable: true };
    let ocupada = false;
    const inicios: number[] = [];
    const r = crearReintentador({
      cargar: async () => { inicios.push(Date.now()); ocupada = true; await new Promise((res) => setTimeout(res, 8_000)); ocupada = false; },
      fallo: () => fallo,
      bloqueado: () => false,
      ocupado: () => ocupada,
      azar: () => 1,
    });
    const latido = setInterval(r.revisar, 5_000);
    r.revisar();
    const t0 = Date.now();
    await vi.advanceTimersByTimeAsync(1_000 + 8_000 + 2_000 + 8_000 + 4_000);
    // 1 s → carga de 8 s → 2 s → carga de 8 s → 4 s: tres cargas, y la espera sigue 1-2-4, no se dobló de más.
    expect(inicios.map((x) => x - t0)).toEqual([1_000, 11_000, 23_000]);
    expect(r.intentos).toBe(3);
    fallo = null;
    clearInterval(latido);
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

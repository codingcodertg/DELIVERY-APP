import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ritmoDeLeido } from "./ritmo";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("leído hasta, con calma", () => {
  it("la primera sale ya; las siguientes, una cada 3 s y con el último visto; al salir, lo pendiente", async () => {
    const manda = vi.fn(async () => {});
    const r = ritmoDeLeido(manda);
    for (const s of [1, 2, 3]) r.visto("a", s);
    expect(manda.mock.calls).toEqual([["a", 1]]);
    await vi.advanceTimersByTimeAsync(2999);
    expect(manda).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(manda.mock.calls).toEqual([["a", 1], ["a", 3]]);
    r.visto("a", 4); r.visto("b", 9);
    await r.vacia("a");
    expect(manda.mock.calls.slice(2)).toEqual([["b", 9], ["a", 4]]);
    await vi.advanceTimersByTimeAsync(60000);
    expect(manda).toHaveBeenCalledTimes(4);
  });
  it("lo ya mandado no se repite, y parado no hay ningún temporizador", async () => {
    const manda = vi.fn(async () => {});
    const r = ritmoDeLeido(manda);
    r.visto("a", 5); r.visto("a", 5); r.visto("a", 2);
    await vi.advanceTimersByTimeAsync(10000);
    await r.vacia();
    expect(manda).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("si falla no insiste sola; se manda al salir. Tras «no leído» se empieza de cero", async () => {
    const manda = vi.fn(async () => {}).mockRejectedValueOnce(new Error("sin red"));
    const r = ritmoDeLeido(manda);
    r.visto("a", 5);
    await vi.advanceTimersByTimeAsync(10000);
    expect(manda).toHaveBeenCalledTimes(1);
    await r.vacia("a");
    expect(manda).toHaveBeenCalledTimes(2);
    expect(r.adelantado().get("a")).toBe(5);
    r.olvida("a");
    expect(r.adelantado().has("a")).toBe(false);
    r.visto("a", 5);
    expect(manda).toHaveBeenCalledTimes(3);
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mideLaLista } from "./usa-medida-de-rutas";

// D-1216: un 429 del servidor de rutas ya no deja la ruta «sin medida»: se espera y se pide otra vez.
const orden = (id: string, lat: number, lng: number) => ({ id, delivery_lat: lat, delivery_lng: lng, delivery_date: "2026-11-28", stage: "ready" });
const base = {
  lista: [{ tipo: "D" as const, orden: "a" }, { tipo: "D" as const, orden: "b" }],
  ordenes: [orden("a", 26.2, -98.2), orden("b", 26.3, -98.1)],
  base: [26.1, -97.9] as [number, number],
  coordsDeTienda: () => null,
  fecha: "2026-11-28",
  esperaMs: 0,
};
const ok = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ miles: 20, duration_seconds: 1800, legs: [600, 600, 600] }) };
const demasiadas = { ok: false, status: 429, headers: { get: (n: string) => (n === "Retry-After" ? "3" : null) }, json: async () => ({ error: "Too many requests" }) };

describe("D-1216 · la medida aguanta el límite de peticiones", () => {
  it("un 429 y luego bien: la ruta queda medida", async () => {
    const r = [demasiadas, ok];
    let n = 0;
    const m = await mideLaLista({ ...base, pide: (async () => r[n++]) as never });
    expect(n).toBe(2);
    expect(m.medida.miles).toBe(20);
  });
  it("tres 429 seguidos: falla (no se queda pidiendo para siempre)", async () => {
    let n = 0;
    await expect(mideLaLista({ ...base, pide: (async () => { n++; return demasiadas; }) as never })).rejects.toThrow();
    expect(n).toBe(3);
  });
  it("el límite del servidor es por usuario y de 120 por minuto", () => {
    const src = readFileSync(join(__dirname, "../app/api/optimize-route/route.ts"), "utf8");
    expect(src).toMatch(/clave: "optimize-route", max: 120, ventanaSeg: 60, usuario: auth\.user\.id/);
  });
});

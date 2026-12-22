import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cuentaDeAvisos, paradasTarde } from "./tarde-en-la-ruta";

const o = (id: string, delivery_windows: string | null) => ({ id, delivery_windows });
describe("las paradas tarde de una ruta", () => {
  it("después del cierre de su ventana; en punto, sin llegada o sin ventana, no", () => {
    const p = [o("a", "0800-1000"), o("b", "0800-1000"), o("c", "0800-1000"), o("d", null)];
    expect(paradasTarde(p, { a: "10:01", b: "10:00", d: "23:00" }).map((x) => x.id)).toEqual(["a"]);
    expect(paradasTarde(p, undefined)).toEqual([]);
  });
});
describe("el número del «⚠»", () => {
  it("cuenta paradas, no clases de aviso; una con dos avisos es una", () => {
    expect(cuentaDeAvisos([{ ordenes: ["a", "b", "c"] }])).toBe(3);
    expect(cuentaDeAvisos([{ ordenes: ["a", "b"] }, { ordenes: ["b"] }])).toBe(2);
    expect(cuentaDeAvisos([{ ordenes: ["a"] }, {}, { ordenes: [] }])).toBe(3);
    expect(cuentaDeAvisos([])).toBe(0);
  });
});
it("el panel y la tarjeta usan la misma cuenta", () => {
  const p = readFileSync(join(process.cwd(), "src/app/(app)/routes/page.tsx"), "utf8");
  expect(p).toContain("const lateStops = paradasTarde(stops, routeEtas[u.key]);");
  expect(p).toContain("tarde: paradasTarde(stops, routeEtas[u.key]).length");
});

import { expect, it } from "vitest";
import { mideLaLista, type EntradaDeOptimizar } from "@/lib/optimiza-la-ruta";
import { entradaEnOrden, optimizaSinEmpeorar, reglasDeLaEntrada } from "@/lib/optimiza-sin-empeorar";
import { conLasEsperas } from "@/lib/inserta-el-par";
import type { ParadaDeLaLista } from "@/lib/lista-unica";
import { optimizaConRelevos } from "./optimiza-con-relevos";
import { relevosAlReves, SIN_RELEVOS } from "./relevo-en-la-ruta";

/** Rutas inventadas con los dos pasos de un relevo dentro, en orden, y otras paradas. */
let s = 3;
const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
const donde = () => ({ lat: 40 + rnd() * 0.25, lng: -100 + rnd() * 0.5 });
const AB = new Map([["b", "a"]]);
const ruta = (otras: number): EntradaDeOptimizar => {
  const S2 = donde(), f: ["P" | "D", string, ReturnType<typeof donde>][] = [["P", "a", donde()], ["D", "a", S2], ["P", "b", S2], ["D", "b", donde()]];
  for (let i = 0; i < otras; i++) f.push(["P", "r" + i, donde()], ["D", "r" + i, donde()]);
  return {
    paradas: f.map(([t, id]): ParadaDeLaLista => (t === "P" ? { tipo: "P", ordenes: [id], tienda: "de-" + id } : { tipo: "D", orden: id })),
    puntos: f.map((x) => x[2]), cambios: f.map((x) => (x[0] === "P" ? 2 : -2)), servicios: f.map(() => 10), base: { lat: 40, lng: -100 }, capacidad: 10, salidaMin: 480,
  };
};

it("Optimizar deja b detrás de a en 300 rutas, sigue optimizando y nunca empeora la que había", () => {
  s = 3;
  let alRevesAntes = 0, mejoran = 0;
  for (let k = 0; k < 300; k++) {
    const e = ruta(k % 5), r = optimizaConRelevos(e, AB);
    if (relevosAlReves(optimizaSinEmpeorar(e).paradas, AB).length) alRevesAntes++;
    expect(relevosAlReves(r.paradas, AB)).toEqual([]);
    const antes = mideLaLista(conLasEsperas(e, AB)), queda = conLasEsperas(entradaEnOrden(e, r.paradas), AB), despues = mideLaLista(queda);
    expect(despues.centiMillas).toBeLessThanOrEqual(antes.centiMillas);
    expect(r.despues.centiMillas).toBe(despues.centiMillas);
    expect(r.reglas.violaciones).toEqual(reglasDeLaEntrada(queda));
    if (r.cambio) mejoran++;
  }
  expect(alRevesAntes).toBeGreaterThan(50); // el optimizador solo SÍ los ponía al revés
  expect(mejoran).toBeGreaterThan(150);
}, 120_000);

it("sin relevos es el optimizador de siempre", () => {
  s = 8;
  for (let k = 0; k < 40; k++) { const e = ruta(k % 4); expect(optimizaConRelevos(e, SIN_RELEVOS)).toEqual(optimizaSinEmpeorar(e)); }
}, 60_000);

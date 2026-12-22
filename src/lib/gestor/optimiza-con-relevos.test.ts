import { expect, it } from "vitest";
import { mideLaLista, type EntradaDeOptimizar } from "@/lib/optimiza-la-ruta";
import { entradaEnOrden, noEsPeorSalvoLaTarde, optimizaSinEmpeorar, reglasDeLaEntrada } from "@/lib/optimiza-sin-empeorar";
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

it("300 rutas con ventanas y dos relevos, algunas ya al revés: la guarda de siempre con la espera de verdad, y ningún otro relevo al revés", () => {
  s = 17;
  const dos = new Map([["b", "a"], ["d", "c"]]), regresos = (e: EntradaDeOptimizar) => reglasDeLaEntrada(e).filter((v) => v.clave === "regreso_a_la_misma_tienda").length;
  let quedan = 0, mejoran = 0;
  for (let k = 0; k < 300; k++) {
    const x = ruta(1 + (k % 2)), y = ruta(0), otro = new Map([["a", "c"], ["b", "d"]]);
    const cd = y.paradas.map((p): ParadaDeLaLista => (p.tipo === "P" ? { ...p, ordenes: [otro.get(p.ordenes[0])!], tienda: "de-" + otro.get(p.ordenes[0]) } : { tipo: "D", orden: otro.get(p.orden)! }));
    let e: EntradaDeOptimizar = { ...x, paradas: [...x.paradas, ...cd], puntos: [...x.puntos, ...y.puntos], cambios: [...x.cambios, ...y.cambios], servicios: [...x.servicios!, ...y.servicios!] };
    e = { ...e, ventanas: e.paradas.map((p) => (p.tipo === "D" && rnd() < 0.5 ? { abre: 480, cierra: 600 + Math.floor(rnd() * 240), estrecha: rnd() < 0.5 } : null)) };
    if (k % 3 === 0) e = entradaEnOrden(e, [e.paradas[2], e.paradas[3], e.paradas[0], e.paradas[1], ...e.paradas.slice(4)]);
    const r = optimizaConRelevos(e, dos), era = relevosAlReves(e.paradas, dos), es = relevosAlReves(r.paradas, dos);
    expect(es.filter((b) => !era.includes(b))).toEqual([]);
    expect(r.relevosAlReves).toEqual(es);
    const antes = conLasEsperas(e, dos), despues = conLasEsperas(entradaEnOrden(e, r.paradas), dos);
    expect(r.despues).toEqual(mideLaLista(despues)); // se anuncia lo que se guarda
    if (r.cambio) { mejoran++; expect(noEsPeorSalvoLaTarde(mideLaLista(antes), mideLaLista(despues), regresos(antes), regresos(despues))).toBe(true); }
    else expect(r.paradas).toEqual(e.paradas);
    if (es.length) quedan++;
  }
  expect(mejoran).toBeGreaterThan(100);
  expect(quedan).toBeGreaterThan(0);
}, 120_000);

it("sin relevos es el optimizador de siempre", () => {
  s = 8;
  for (let k = 0; k < 40; k++) { const e = ruta(k % 4); expect(optimizaConRelevos(e, SIN_RELEVOS)).toEqual(optimizaSinEmpeorar(e)); }
}, 60_000);

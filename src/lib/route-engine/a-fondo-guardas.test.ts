import { describe, expect, it } from "vitest";
import { PARAMETROS_POR_DEFECTO } from "./evalua";
import { planifica } from "./planifica";
import type { ChoferEntrada, Entrada, OrdenEntrada, Parametros, Plan, Violacion } from "./types";

/**
 * Buscar a fondo «sin empeorar nada» se mira por CLASE y tamaño, no por cuenta (revisión del 2026-12-22): cambiar un retraso en una
 * ventana ancha por una ventana estrecha perdida deja la misma cuenta y es peor. Días inventados al azar, con ventanas estrechas,
 * zonas, historia, cargas partidas y paradas fijadas; los números sueltos son los días que lo destaparon.
 */
const rng = (s0: number) => { let s = (s0 * 7919 + 13) % 2147483648; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; };
interface Op { N?: number; C?: number; raro?: boolean; zonas?: boolean; fijadas?: boolean; grandes?: boolean; relevos?: boolean; turno?: number }
function diaMezclado(k: number, op: Op = {}): Entrada {
  const az = rng(k), q = (n: number) => Math.floor(az() * n);
  const T = ["t0", "t1", "t2"], N = op.N ?? 6 + q(7), C = op.C ?? 1 + q(3);
  const P = [...T, ...Array.from({ length: N }, (_, i) => "p" + i)], xy = P.map(() => [az() * 50, az() * 30]);
  const matriz: Entrada["matriz"] = {};
  P.forEach((a, i) => { matriz[a] = {}; P.forEach((b, j) => { if (i === j) return; const d = Math.hypot(xy[i][0] - xy[j][0], xy[i][1] - xy[j][1]); const r = op.raro ? az() : 1;
    if (r < 0.02) return; matriz[a][b] = r < 0.03 ? { minutos: NaN, millas: 3 } : r < 0.04 ? { minutos: Infinity, millas: 5 } : r < 0.08 ? { minutos: 0, millas: 0 } : r < 0.1 ? { minutos: 7.5, millas: 3.333 } : { minutos: Math.round(d * 1.6) + 2, millas: Math.round(d * 100) / 100 }; }); });
  const Z = ["norte", "sur", "este"];
  const choferes: ChoferEntrada[] = Array.from({ length: C }, (_, i) => ({ id: "c" + i, nombre: "C" + i, base: T[q(3)], capacidad: op.raro && az() < 0.1 ? 0 : [6, 8, 10][q(3)], entrada: 480, salida: op.raro && az() < 0.1 ? 480 : 480 + (op.turno ?? 280 + q(260)), vuelveABase: az() > 0.1,
    ...(op.zonas && az() < 0.8 ? { zonas: [Z[q(3)]] } : {}), ...(az() < 0.15 ? { fin: T[q(3)] } : {}), habilidades: az() < 0.6 ? ["Lift"] : [] }));
  const ordenes: OrdenEntrada[] = Array.from({ length: N }, (_, i) => { const origen = T[q(3)], fij = op.fijadas && az() < 0.3 ? "c" + q(C) : null, v = az() < 0.5;
    const destT = az() < 0.35;
    return { id: "o" + i, codigo: "K" + i, entrada: "2026-01-05 " + (1000 + q(8)), origen: op.raro && az() < 0.03 ? null : origen, destino: destT ? T.filter((x) => x !== origen)[q(2)] : "p" + i,
      pallets: op.raro && az() < 0.12 ? [0, -1, 0.15, 2.333][q(4)] : op.grandes && az() < 0.12 ? 11 + q(8) : [0.5, 1, 2, 3, 4][q(5)], ventana: v ? [480 + q(3) * 30, 570 + q(8) * 45] : null, estrecha: v && az() < 0.25, builder: az() < 0.3,
      servicioRecogidaMin: q(9), cargaFijaMin: az() < 0.6 ? 18 : undefined, servicioEntregaMin: 10 + q(12), choferFijado: fij, recogidaHecha: !!fij && az() < 0.3,
      prioridad: (["critical", "high", "normal", "normal", "low"] as const)[q(5)], ...(op.zonas ? { zona: ["norte", "sur", "este", ""][q(4)], zonaRecogida: origen === "t0" ? "norte" : origen === "t1" ? "sur" : "este" } : {}),
      ...(az() < 0.12 ? { requisitos: ["Lift"] } : {}), ...(op.fijadas && !fij && az() < 0.15 ? { puesto: 1 + q(3) } : {}), ...(op.relevos && az() < 0.15 ? { recogidaDesde: 540 + q(150) } : {}), ...(op.zonas && az() < 0.4 ? { afinidad: { c0: az(), c1: az() } } : {}) } as OrdenEntrada; });
  const e: Entrada = { ordenes, choferes, matriz };
  if (op.fijadas) { const c = "c" + q(C), s = ordenes.filter((o) => o.choferFijado === c && !o.recogidaHecha).slice(0, 2); if (s.length) e.secuenciaFijada = { [c]: s.flatMap((o) => [{ orden: o.id, tipo: "P" as const }, { orden: o.id, tipo: "D" as const }]) }; }
  if (op.raro && az() < 0.5) e.porHora = { t0: { t1: { 16: { minutos: 40, millas: 11 }, 18: { minutos: 9, millas: 11 } } }, t1: { t2: { 17: { minutos: 61, millas: 7 } } } };
  return e;
}

const par = (mas: Partial<Parametros> = {}): Parametros => ({ ...PARAMETROS_POR_DEFECTO, ...mas });
const F: Op = { fijadas: true, relevos: true, grandes: true };
const RANGO: Record<string, number> = { critical: 0, high: 1, normal: 2, low: 3 };
const cuanto = (v: Violacion) => { const n = (v.detalle ?? "").match(/\d+(\.\d+)?/g)?.map(Number) ?? []; return v.tipo === "capacidad" ? n[0] - n[1] : n[0] ?? 1; };
const deClase = (p: Plan, t: string) => p.violaciones.filter((v) => v.tipo === t).map(cuanto).sort((a, b) => b - a);
const comprueba = (k: number, e: Entrada, p: Parametros, entreIguales = false) => {
  const antes = planifica(e, p), plan = planifica(e, { ...p, aFondo: true }), dia = `día ${k}`;
  expect(plan.sinAsignar.length, dia).toBeLessThanOrEqual(antes.sinAsignar.length);
  for (const t of new Set(plan.violaciones.map((v) => v.tipo))) {
    const a = deClase(antes, t), b = deClase(plan, t);
    expect(b.length, `${dia} ${t}`).toBeLessThanOrEqual(a.length);
    b.forEach((x, i) => expect(x, `${dia} ${t}`).toBeLessThanOrEqual(a[i]));
  }
  // D-415: quien tenía ruta solo la pierde por algo de MÁS prioridad. `entreIguales`: o de la misma, al buscar sin la zona o sin la historia.
  const rango = (id: string) => RANGO[e.ordenes.find((o) => o.id === id.split("#")[0])!.prioridad!];
  const f0 = antes.sinAsignar.map((s) => s.orden), f1 = plan.sinAsignar.map((s) => s.orden), entro = Math.min(9, ...f0.filter((x) => !f1.includes(x)).map(rango));
  for (const x of f1.filter((y) => !f0.includes(y))) expect(rango(x), `${dia}: ${x} pierde su ruta`).toBeGreaterThan(entreIguales ? entro - 1 : entro);
  // Lo que fijó una persona sigue en su orden, si el plan de antes lo dejaba.
  for (const [c, fija] of Object.entries(e.secuenciaFijada ?? {})) {
    const ks = fija.map((x) => x.tipo + x.orden), de = (q: Plan) => q.rutas.find((r) => r.chofer === c)!.paradas.map((x) => x.tipo + x.orden).filter((x) => ks.includes(x)).join();
    if (de(antes) === ks.join()) expect(de(plan), dia).toBe(ks.join());
  }
  return { antes, plan };
};

describe("buscar a fondo no cambia una cosa por otra peor", () => {
  it("una ventana estrecha perdida no se paga con un retraso ancho", () => {
    const { antes } = comprueba(20277, diaMezclado(20277, F), par({ dePaso: { porcientoDeJornada: 5, maxMin: 30, millas: 3 } }));
    expect(antes.violaciones.map((v) => v.tipo)).toEqual(["retraso_sobre_el_tope"]); // el plan normal ya traía una: ahí la cuenta engañaba
  }, 60_000);
  // Al buscar sin la zona o sin la historia chocan dos decisiones: D-421 (la zona nunca deja una orden fuera: manda la CUENTA) y
  // D-415 (la prioridad). Aquí salen una normal y entran una normal y una baja: una menos fuera. Si no se dejara, la zona dejaría una
  // orden fuera, y lo prohíben `zonas-en-el-motor.test.ts` y `zona-de-la-recogida.test.ts`. Pregunta abierta para el dueño.
  it("al quitar la zona o la historia, una orden puede ceder a otra de su prioridad si así queda una menos fuera, nunca a una de menos", () => {
    comprueba(9019, diaMezclado(9019, { zonas: true, turno: 380 }), par({ pesos: { ...par().pesos, historia: 240 } }), true);
  }, 60_000);
  it("las paradas fijadas no cambian de orden", () => { comprueba(5621, diaMezclado(5621, { fijadas: true, turno: 310 }), par()); }, 60_000);
  it("en 60 días al azar", () => {
    let estrechas = 0, mete = 0;
    for (let k = 1; k <= 60; k++) {
      const e = diaMezclado(k, { ...F, zonas: k % 2 === 0, turno: 260 + (k % 5) * 40 });
      const { antes, plan } = comprueba(k, e, par());
      estrechas += e.ordenes.filter((o) => o.estrecha).length;
      if (plan.sinAsignar.length < antes.sinAsignar.length) mete++;
    }
    expect(estrechas).toBeGreaterThan(20);
    expect(mete).toBeGreaterThan(0);
  }, 240_000);
});

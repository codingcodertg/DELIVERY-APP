import { describe, expect, it } from "vitest";
import { PARAMETROS_POR_DEFECTO } from "./evalua";
import { planifica } from "./planifica";
import { validaLaRuta } from "./validador";
import type { ChoferEntrada, Entrada, OrdenEntrada, Parametros, Plan } from "./types";

/** `aFondo` (motor-12) busca más, pero nunca cambia un plan por otro peor en algo de lo que se mira. Días inventados y apretados. */
const A_FONDO: Parametros = { ...PARAMETROS_POR_DEFECTO, aFondo: true };
const RANGO: Record<string, number> = { critical: 0, high: 1, normal: 2, low: 3 };

function diaApretado(semilla: number): Entrada {
  let s = semilla * 7919;
  const azar = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const q = (n: number) => Math.floor(azar() * n);
  const T = ["t0", "t1"], N = 6 + q(6), C = 1 + q(2);
  const puntos = [...T, ...Array.from({ length: N }, (_, i) => "p" + i)];
  const xy = puntos.map(() => [azar() * 50, azar() * 30]);
  const matriz: Entrada["matriz"] = Object.fromEntries(puntos.map((a, i) => [a, Object.fromEntries(puntos.flatMap((b, j) => {
    const d = Math.hypot(xy[i][0] - xy[j][0], xy[i][1] - xy[j][1]);
    return i === j ? [] : [[b, { minutos: Math.round(d * 1.6) + 2, millas: Math.round(d * 100) / 100 }]];
  }))]));
  const choferes: ChoferEntrada[] = Array.from({ length: C }, (_, i) => ({ id: "c" + i, nombre: "C" + i, base: T[i % 2], capacidad: 8, entrada: 480, salida: 480 + 300 + q(200), vuelveABase: true }));
  const ordenes = Array.from({ length: N }, (_, i) => ({
    id: "o" + i, codigo: "K" + i, entrada: "2026-01-05 " + (1000 + i), origen: T[q(2)], destino: "p" + i, pallets: 1 + q(4), ventana: azar() < 0.4 ? [480, 600 + q(240)] : null, estrecha: false, builder: azar() < 0.3,
    servicioRecogidaMin: 5, servicioEntregaMin: 15, choferFijado: null, prioridad: (["critical", "high", "normal", "low"] as const)[q(4)],
  })) as OrdenEntrada[];
  return { ordenes, choferes, matriz };
}
const reglasRotas = (e: Entrada, p: Plan) => p.rutas.reduce((n, r) => n + (r.paradas.length ? validaLaRuta({ chofer: e.choferes.find((c) => c.id === r.chofer)!, ordenes: e.ordenes.filter((o) => r.paradas.some((x) => x.orden === o.id)), secuencia: r.paradas }).violaciones.length : 0), 0);
const jornada = (p: Plan) => p.rutas.reduce((n, r) => n + r.duracionMin, 0);
const masImportante = (e: Entrada, p: Plan) => Math.min(9, ...p.sinAsignar.map((x) => RANGO[e.ordenes.find((o) => o.id === x.orden)!.prioridad ?? "normal"]));

describe("buscar a fondo", () => {
  it("en 80 días apretados: nunca más fuera, nada más importante fuera, sin violaciones, y cada orden una sola vez", () => {
    let meteMas = 0, mejora = 0;
    for (let k = 1; k <= 80; k++) {
      const e = diaApretado(k), antes = planifica(e), plan = planifica(e, A_FONDO);
      expect(plan.sinAsignar.length, `día ${k}`).toBeLessThanOrEqual(antes.sinAsignar.length);
      expect(masImportante(e, plan), `día ${k}`).toBeGreaterThanOrEqual(masImportante(e, antes));
      expect(plan.violaciones, `día ${k}`).toEqual([]);
      expect(reglasRotas(e, plan), `día ${k}: volver a la misma tienda, descargar primero`).toBeLessThanOrEqual(reglasRotas(e, antes));
      const cuentas = [...plan.rutas.flatMap((r) => r.paradas.filter((p) => p.tipo === "D").map((p) => p.orden)), ...plan.sinAsignar.map((x) => x.orden)].sort();
      expect(cuentas, `día ${k}`).toEqual(e.ordenes.map((o) => o.id).sort());
      if (plan.sinAsignar.length < antes.sinAsignar.length) { meteMas++; continue; }
      if (JSON.stringify(plan.rutas) !== JSON.stringify(antes.rutas)) mejora++;
    }
    // Que la prueba no pase por no hacer nada.
    expect(meteMas).toBeGreaterThan(0);
    expect(mejora).toBeGreaterThan(0);
  }, 120_000);

  it("a igualdad de órdenes servidas no cuesta ni una milla, ni un minuto de jornada, ni de retraso más", () => {
    let comparados = 0;
    for (let k = 1; k <= 80; k++) {
      const e = diaApretado(k), antes = planifica(e), plan = planifica(e, A_FONDO);
      if (antes.sinAsignar.length || plan.sinAsignar.length) continue;
      comparados++;
      expect(plan.coste.millas, `día ${k}`).toBeLessThanOrEqual(antes.coste.millas + 1e-6);
      expect(jornada(plan), `día ${k}`).toBeLessThanOrEqual(jornada(antes));
      expect(plan.coste.tardeMin, `día ${k}`).toBeLessThanOrEqual(antes.coste.tardeMin);
    }
    expect(comparados).toBeGreaterThan(5);
  }, 120_000);

  it("el mismo día da siempre el mismo plan", () => {
    const e = diaApretado(3);
    expect(planifica(structuredClone(e), A_FONDO)).toEqual(planifica(e, A_FONDO));
  }, 60_000);
});

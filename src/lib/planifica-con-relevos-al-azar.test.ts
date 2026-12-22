import { describe, expect, it } from "vitest";
import { PARAMETROS_POR_DEFECTO, parteOrdenesGrandes, planifica, type ChoferEntrada, type Entrada, type OrdenEntrada } from "./route-engine";
import { planificaConRelevos } from "./planifica-con-relevos";

/**
 * Lo que un relevo nunca puede costar (revisión del 2026-12-22). El plan llegó a dejar fuera el paso a y mandar igual el paso b, y a
 * quitarle el sitio a una orden ajena o numerada para que el relevo cuadrara. Días inventados al azar, siempre los mismos; los números
 * sueltos son los que lo destaparon.
 */
const rng = (s0: number) => { let s = (s0 * 7919 + 13) % 2147483648; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; };
interface Op { N?: number; C?: number; raro?: boolean; zonas?: boolean; fijadas?: boolean; grandes?: boolean; relevos?: boolean; turno?: number }
function dia(k: number, op: Op = {}): Entrada {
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

type Par = { paso: string; anterior: string };
const T = ["t0", "t1", "t2"], base = (s: string) => s.split("#")[0];
/** Las órdenes `a` y `b` del día pasan a ser los dos pasos de un relevo. */
const une = (rel: Par[], a: OrdenEntrada, b: OrdenEntrada, az: () => number) => {
  if (!rel.some((r) => r.paso === a.id) || !T.includes(a.destino!)) a.destino = T.filter((t) => t !== a.origen)[Math.floor(az() * 2)];
  b.origen = a.destino; if (b.destino === b.origen) b.destino = T.find((t) => t !== b.origen)!;
  b.recogidaHecha = false; b.pallets = a.pallets; rel.push({ paso: b.id, anterior: a.id });
};
const conPares = (k: number, op: Op, semilla: number, cuantos: number, cadena = false) => {
  const e = dia(k, op), rel: Par[] = [], az = rng(semilla), os = e.ordenes as OrdenEntrada[];
  if (cadena) { une(rel, os[0], os[1], az); une(rel, os[1], os[2], az); } else for (let i = 0; i < 2 * cuantos && i + 1 < os.length; i += 2) une(rel, os[i], os[i + 1], az);
  for (const [c, sec] of Object.entries(e.secuenciaFijada ?? {})) (e.secuenciaFijada as Record<string, unknown>)[c] = sec.filter((p) => !(p.tipo === "P" && os.find((o) => o.id === p.orden)?.recogidaHecha));
  return { e, rel };
};
/** Comprueba el día entero y devuelve cuántas quedan fuera con el motor solo y con los relevos. */
const comprueba = (nombre: string, { e, rel }: { e: Entrada; rel: Par[] }, aFondo: boolean) => {
  const p = { ...PARAMETROS_POR_DEFECTO, aFondo, dePaso: { porcientoDeJornada: 5, maxMin: 30, millas: 3 } };
  const solo = planifica(e, p), plan = planificaConRelevos({ ...e, relevos: rel }, p);
  const trozos = parteOrdenesGrandes(e.ordenes, e.choferes).ordenes, D = new Map<string, number[]>(), P = new Map<string, number>();
  for (const x of plan.rutas) for (const q of x.paradas) { const id = base(q.orden); if (q.tipo === "D") D.set(id, [...(D.get(id) ?? []), q.llegada]); else P.set(id, Math.min(P.get(id) ?? Infinity, q.inicioServicio)); }
  const fijas = new Set([...Object.values(e.secuenciaFijada ?? {}).flat().map((q) => q.orden), ...e.ordenes.filter((o) => Number(o.puesto) > 0).map((o) => o.id)]);
  const avisados = new Set((plan.relevos ?? []).map((r) => r.paso)), pasos = new Set(rel.map((r) => r.paso)), mal: string[] = [];
  for (const { paso, anterior } of rel) {
    const sale = P.get(paso), llega = D.get(anterior) ?? [];
    if (sale == null) continue;
    const bien = llega.length === trozos.filter((o) => base(o.id) === anterior).length && sale >= Math.max(...llega) + 60;
    if (!bien && !(fijas.has(paso) && avisados.has(paso))) mal.push(`${paso} sale sin que haya llegado ${anterior}`);
  }
  const f0 = new Map(solo.sinAsignar.map((s) => [base(s.orden), s.motivo])), f1 = new Map(plan.sinAsignar.map((s) => [base(s.orden), s.motivo]));
  for (const [id, motivo] of f1) {
    if (f0.has(id)) continue;
    if (!pasos.has(id) || fijas.has(id)) mal.push(`${id} pierde su sitio`);
    else if (motivo !== "espera_al_relevo") mal.push(`${id} dice ${motivo}`);
  }
  for (const o of trozos) if (!plan.rutas.some((x) => x.paradas.some((q) => q.tipo === "D" && q.orden === o.id)) && !f1.has(base(o.id))) mal.push(`${o.id} se pierde sin decirlo`);
  expect(mal, nombre).toEqual([]);
  return { solo: f0.size, con: f1.size };
};

describe("un relevo no manda el paso b sin su paso a, ni le quita el sitio a nadie más", () => {
  it("había un plan con las cinco: van las cinco", () => {
    expect(comprueba("40001", conPares(40001, { N: 5, C: 2, turno: 600 }, 1, 1), false)).toEqual({ solo: 0, con: 0 });
  });
  it("buscando a fondo, con zonas y con un paso a mayor que el camión, que va en cargas", () => {
    for (const k of [38, 81, 136]) comprueba(`6${k}`, conPares(60000 + k, { N: 9, C: 2, turno: 570, zonas: true, grandes: true }, k, 2), true);
  }, 120_000);
  it("en 240 días al azar: pares, cadenas de tres, paradas fijadas y numeradas, turnos cortos y órdenes grandes", () => {
    const FORMAS: Op[] = [{}, { fijadas: true }, { grandes: true, zonas: true }, { fijadas: true, grandes: true, turno: 300 }, { turno: 240 }, { grandes: true }];
    let numeradas = 0;
    for (let k = 1; k <= 240; k++) {
      const d = conPares(k + 700, FORMAS[k % 6], k, 1 + (k % 3), k % 5 === 0);
      numeradas += d.e.ordenes.filter((o) => Number(o.puesto) > 0).length;
      comprueba(`día ${k}`, d, false);
    }
    expect(numeradas).toBeGreaterThan(20);
  }, 120_000);
});

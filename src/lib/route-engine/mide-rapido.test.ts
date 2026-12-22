import { describe, expect, it } from "vitest";
import { costeDeRutas, evaluaRuta, PARAMETROS_POR_DEFECTO, zonasReclamadas, type Contexto } from "./evalua";
import { creaMedidorRapido } from "./mide-rapido";
import type { ChoferEntrada, OrdenEntrada, ParadaRef, Parametros, RutaEvaluada } from "./types";

/**
 * `mide-rapido` tiene que elegir EXACTAMENTE el hueco que elegiría probar todas las parejas con `evaluaRuta`. Si alguien añade una
 * regla a `evaluaRuta` y no aquí, esta prueba lo dice. Días inventados, siempre los mismos.
 */
let s = 5;
const azar = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
const q = (n: number) => Math.floor(azar() * n);
const ADELANTO: Record<string, number> = { critical: 2, high: 1 };

function dia() {
  const T = ["t0", "t1", "t2"], N = 4 + q(7), C = 2 + q(2);
  const P = [...T, ...Array.from({ length: N }, (_, i) => "o" + i)];
  const xy = new Map(P.map((p) => [p, [azar() * 40, azar() * 25]]));
  const matriz: Record<string, Record<string, { minutos: number; millas: number }>> = {};
  for (const a of P) { matriz[a] = {}; for (const b of P) if (a !== b && azar() > 0.01) { const d = Math.hypot(xy.get(a)![0] - xy.get(b)![0], xy.get(a)![1] - xy.get(b)![1]); matriz[a][b] = { minutos: Math.round(d * 1.7 + azar() * 4), millas: Math.round(d * 120) / 100 }; } }
  const choferes: ChoferEntrada[] = Array.from({ length: C }, (_, i) => ({ id: "c" + i, nombre: "C" + i, base: T[q(3)], capacidad: [6, 8, 10][q(3)], entrada: 480, salida: [700, 900, 1050][q(3)], vuelveABase: azar() > 0.2, ...(azar() < 0.5 ? { zonas: [["norte", "sur"][q(2)]] } : {}), ...(azar() < 0.2 ? { fin: T[q(3)] } : {}) }));
  const ordenes: OrdenEntrada[] = Array.from({ length: N }, (_, i) => {
    const origen = T[q(3)], conVentana = azar() < 0.7;
    return { id: "x" + i, codigo: null, entrada: null, origen, destino: azar() < 0.35 ? T.filter((x) => x !== origen)[q(2)] : "o" + i, pallets: [0.5, 1, 2, 3, 5][q(5)], ventana: conVentana ? [480 + q(4) * 60, 600 + q(8) * 60] : null, estrecha: conVentana && azar() < 0.2, builder: azar() < 0.3,
      servicioRecogidaMin: q(12), servicioEntregaMin: 10 + q(15), cargaFijaMin: azar() < 0.6 ? 18 + q(2) * 8 : undefined, choferFijado: azar() < 0.1 ? "c" + q(C) : null, recogidaHecha: azar() < 0.1,
      zona: ["norte", "sur", ""][q(3)], zonaRecogida: ["norte", "sur", ""][q(3)], prioridad: (["critical", "high", "normal"] as const)[q(3)], recogidaDesde: azar() < 0.15 ? 540 + q(200) : null, ...(azar() < 0.3 ? { afinidad: { c0: azar(), c1: azar() } } : {}) } as OrdenEntrada;
  });
  const parametros: Parametros = { ...PARAMETROS_POR_DEFECTO, pesos: { ...PARAMETROS_POR_DEFECTO.pesos, historia: q(2) * 240 }, balancePor: azar() < 0.3 ? "ordenes" : "tiempo" };
  const ctx: Contexto = { ordenes: new Map(ordenes.map((o) => [o.id, o])), matriz, parametros, zonasReclamadas: zonasReclamadas(choferes), ...(azar() < 0.4 ? { porHora: { t0: { t1: { 16: { minutos: 50, millas: 11 }, 19: { minutos: 9, millas: 11 } } }, t1: { t2: { 17: { minutos: 61, millas: 7 } } } } } : {}) };
  return { choferes, ordenes, ctx, parametros };
}

/** La búsqueda larga: todas las parejas, de atrás hacia delante, con la cuenta de verdad. */
function aLoLargo(o: OrdenEntrada, c: ChoferEntrada, base: ParadaRef[], rutas: Map<string, RutaEvaluada>, ctx: Contexto, choferes: ChoferEntrada[]) {
  const toleradas = evaluaRuta(c, base, ctx).violaciones.length;
  let mejor: { p: number; d: number; nota: [number, number, number] } | undefined;
  const prueba = (p: number, d: number) => {
    const D: ParadaRef = { orden: o.id, tipo: "D" };
    const sec: ParadaRef[] = p < 0 ? [...base.slice(0, d), D, ...base.slice(d)] : [...base.slice(0, p), { orden: o.id, tipo: "P" }, ...base.slice(p, d), D, ...base.slice(d)];
    const r = evaluaRuta(c, sec, ctx);
    if (r.violaciones.length > toleradas) return;
    const total = costeDeRutas(choferes.map((x) => (x.id === c.id ? r : rutas.get(x.id)!)), ctx.parametros.pesos, ctx.parametros.balancePor).total;
    const adelanto = r.paradas.reduce((a, x) => a + (x.tipo === "D" ? (ADELANTO[ctx.ordenes.get(x.orden)!.prioridad ?? ""] ?? 0) * x.inicioServicio : 0), 0);
    const nota: [number, number, number] = [total, adelanto, r.fin];
    const k = mejor ? nota.findIndex((x, i) => x !== mejor!.nota[i]) : 0;
    if (!mejor || (k >= 0 && nota[k] < mejor.nota[k])) mejor = { p, d, nota };
  };
  if (o.recogidaHecha) for (let d = base.length; d >= 0; d--) prueba(-1, d);
  else for (let p = base.length; p >= 0; p--) for (let d = base.length; d >= p; d--) prueba(p, d);
  return mejor && { p: mejor.p, d: mejor.d, total: mejor.nota[0] };
}

describe("mide-rapido elige el mismo hueco que probarlos todos con evaluaRuta", () => {
  it("150 días inventados, con ventanas, zonas, relevos, tráfico, prioridades e historia", () => {
    let comparados = 0, sinHueco = 0;
    for (let k = 0; k < 150; k++) {
      const { choferes, ordenes, ctx } = dia();
      const rapido = creaMedidorRapido(ctx, choferes, (p) => ADELANTO[p] ?? 0);
      const secuencias = new Map<string, ParadaRef[]>(choferes.map((c) => [c.id, []]));
      const rutas = new Map(choferes.map((c) => [c.id, evaluaRuta(c, [], ctx)]));
      for (const o of ordenes) {
        for (const c of choferes) {
          const base = secuencias.get(c.id)!;
          const largo = aLoLargo(o, c, base, rutas, ctx, choferes);
          expect(rapido.mejorHueco(o.id, c.id, base, 0, rutas.values())).toEqual(largo);
          comparados++; if (!largo) sinHueco++;
        }
        const c = choferes[q(choferes.length)], base = secuencias.get(c.id)!, h = aLoLargo(o, c, base, rutas, ctx, choferes);
        if (!h) continue;
        const D: ParadaRef = { orden: o.id, tipo: "D" };
        const sec: ParadaRef[] = h.p < 0 ? [...base.slice(0, h.d), D, ...base.slice(h.d)] : [...base.slice(0, h.p), { orden: o.id, tipo: "P" }, ...base.slice(h.p, h.d), D, ...base.slice(h.d)];
        secuencias.set(c.id, sec); rutas.set(c.id, evaluaRuta(c, sec, ctx));
      }
    }
    expect(comparados).toBeGreaterThan(1500);
    expect(sinHueco).toBeGreaterThan(100);
  }, 60_000);
  it("lo que no sabe medir lo dice (null) y el motor usa la búsqueda larga", () => {
    const { choferes, ordenes, ctx } = dia();
    const sinPunto = { ...ordenes[0], destino: null };
    const c2: Contexto = { ...ctx, ordenes: new Map([[sinPunto.id, sinPunto]]) };
    expect(creaMedidorRapido(c2, choferes, () => 0).mejorHueco(sinPunto.id, choferes[0].id, [], 0, [])).toBeNull();
  });
});

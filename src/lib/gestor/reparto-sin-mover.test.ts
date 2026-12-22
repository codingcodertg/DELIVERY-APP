import { expect, it } from "vitest";
import { escrituraDeLaLista } from "@/lib/lista-unica";
import { puestoEn } from "@/lib/mover-parada";
import { forzaLasQueNoCaben, listaDeLasParadas } from "@/lib/reparto-desde-el-gestor";
import { PARAMETROS_POR_DEFECTO, reparteEntre, type OrdenEntrada, type ParadaRef, type PeticionDeReparto } from "@/lib/route-engine";
import { repartoConRelevosEnOrden } from "./relevo-en-el-reparto";
import { relevosAlReves } from "./relevo-en-la-ruta";

/** Repartos inventados: rutas con paradas, órdenes grandes, ventanas y relevos; unas marcadas ya van con un chofer y pueden cambiar. */
let s = 1;
const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
const n = (k: number) => Math.floor(rnd() * k);
const dos = (id: string): ParadaRef[] => [{ orden: id, tipo: "P" }, { orden: id, tipo: "D" }];
function caso(k: number): { p: PeticionDeReparto; antesDe: Map<string, string> } {
  s = k * 7919 + 13;
  const T = ["t0", "t1", "t2"], N = 5 + n(4), puntos = [...T, ...Array.from({ length: N }, (_, i) => "c" + i)], xy = puntos.map(() => [rnd() * 50, rnd() * 30]);
  const matriz = Object.fromEntries(puntos.map((a, i) => [a, Object.fromEntries(puntos.flatMap((b, j) => { const d = Math.hypot(xy[i][0] - xy[j][0], xy[i][1] - xy[j][1]); return i === j ? [] : [[b, { minutos: Math.round(d * 1.6) + 2, millas: Math.round(d * 100) / 100 }]]; }))]));
  const ordenes: OrdenEntrada[] = Array.from({ length: N }, (_, i) => ({
    id: "o" + i, codigo: "O" + i, entrada: "2026-01-05 0800", origen: T[n(3)], destino: "c" + i, pallets: rnd() < 0.1 ? 12 : 1 + n(4), ventana: rnd() < 0.4 ? [480 + n(3) * 30, 600 + n(6) * 45] : null,
    estrecha: rnd() < 0.2, servicioRecogidaMin: 5, cargaFijaMin: 18, servicioEntregaMin: 10, choferFijado: null,
  }));
  const antesDe = new Map<string, string>();
  if (k % 2) { const [a, b] = ordenes; a.destino = T.find((t) => t !== a.origen)!; b.origen = a.destino; b.pallets = a.pallets; antesDe.set("o1", "o0"); }
  const choferes = ["ana", "beto"].slice(0, 1 + n(2)).map((id) => ({ id, nombre: id, base: T[n(3)], capacidad: 6 + 2 * n(3), entrada: 480, salida: rnd() < 0.3 ? 660 : 1050, vuelveABase: true }));
  // Lo que ya llevan, con las recogidas y las entregas mezcladas como las dejó la oficina.
  const yaLlevan: Record<string, ParadaRef[]> = Object.fromEntries(choferes.map((c) => [c.id, []]));
  for (const o of ordenes.slice(k % 3)) if (rnd() < 0.5) { const l = yaLlevan[choferes[n(choferes.length)].id], i = n(l.length + 1); l.splice(i, 0, dos(o.id)[0]); l.splice(i + 1 + n(l.length - i), 0, dos(o.id)[1]); }
  const llevan = new Set(Object.values(yaLlevan).flat().map((q) => q.orden));
  return { antesDe, p: { entrada: { ordenes, choferes, matriz }, parametros: PARAMETROS_POR_DEFECTO, seleccionadas: ordenes.filter((o) => !llevan.has(o.id) || rnd() < 0.15).map((o) => o.id), elegidos: choferes.map((c) => c.id), yaLlevan } };
}
const plano = (l: readonly ParadaRef[]) => l.map((q) => q.tipo + q.orden);

it("1.000 repartos al azar: lo que cada chofer ya llevaba sigue en su orden y con números en ese orden, y se guarda lo confirmado", () => {
  let motorMueve = 0, conNuevas = 0;
  for (let k = 1; k <= 1000; k++) {
    const { p, antesDe } = caso(k), motor = forzaLasQueNoCaben(reparteEntre(p), p), r = repartoConRelevosEnOrden(motor, p, antesDe);
    const aQuien = new Map(r.rutas.flatMap((x) => x.paradas.map((q) => [q.orden, x.chofer] as const)));
    for (const x of r.rutas) {
      const suya = p.yaLlevan[x.chofer].filter((q) => (aQuien.get(q.orden) ?? x.chofer) === x.chofer), lleva = new Set(suya.map((q) => q.orden));
      if (plano(motor.rutas.find((m) => m.chofer === x.chofer)!.paradas.filter((q) => lleva.has(q.orden))).join() !== plano(suya).join()) motorMueve++;
      expect(plano(x.paradas.filter((q) => lleva.has(q.orden))), "caso " + k).toEqual(plano(suya));
      expect(new Set(plano(x.paradas)).size).toBe(x.paradas.length);
      for (const id of x.nuevas) expect(lleva.has(id)).toBe(false);
      if (x.nuevas.length) conNuevas++;
      // Lo que se escribe, leído de vuelta por sus números: la misma lista que se confirmó, sin un número repetido.
      const lista = listaDeLasParadas(x.paradas, (id) => p.entrada.ordenes.find((o) => o.id === id)!.origen), e = escrituraDeLaLista(lista, 0);
      const filas = e.ids.flatMap((id, i) => [{ q: "D" + id, en: puestoEn(0, i) }, ...(e.pickupSeqById[id] == null ? [] : [{ q: "P" + id, en: e.pickupSeqById[id]! }])]);
      expect(new Set(filas.filter((f) => f.q[0] === "D").map((f) => f.en)).size).toBe(e.ids.length);
      const leida = filas.sort((a, b) => a.en - b.en).map((f) => f.q), visita = (l: string[]) => l.join(" ").replace(/(P\S+ ?)+/g, (g) => g.trim().split(" ").sort().join(" ") + " ").trim();
      expect(visita(leida), "caso " + k).toBe(visita(plano(x.paradas)));
      const yaIban = relevosAlReves(listaDeLasParadas(suya, () => null), antesDe);
      expect(relevosAlReves(lista, antesDe).filter((b) => !yaIban.includes(b))).toEqual([]);
    }
  }
  expect(motorMueve).toBeGreaterThan(0); // el motor solo SÍ movía lo que estaba
  expect(conNuevas).toBeGreaterThan(500);
}, 240_000);

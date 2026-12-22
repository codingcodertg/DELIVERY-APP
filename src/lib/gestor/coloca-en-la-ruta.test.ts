import { describe, expect, it } from "vitest";
import { escrituraDeLaLista, type ParadaDeLaLista } from "@/lib/lista-unica";
import { mideLaLista, type EntradaDeOptimizar } from "@/lib/optimiza-la-ruta";
import { costeConCadaChofer } from "@/lib/inserta-el-par";
import { lecturaDeLaRuta } from "@/lib/route-plan/lectura-de-ruta";
import { puestoEn } from "@/lib/mover-parada";
import { avisoDelPar, colocaEnLaRuta } from "./coloca-en-la-ruta";
import { SIN_RELEVOS } from "./relevo-en-la-ruta";

/** Todo inventado: tres tiendas en una carretera recta (el número es la posición). */
const en = (x: number) => ({ lat: 40, lng: -100 + x * 0.1 });
const TIENDAS: Record<string, { lat: number; lng: number }> = { A: en(0), B: en(5), C: en(9) };
interface O { id: string; de: string; a: number | null; pallets?: number }
const TODAS: O[] = [{ id: "1", de: "A", a: 2 }, { id: "2", de: "A", a: 4 }, { id: "n", de: "B", a: 4.1 }, { id: "m", de: "B", a: 7 }, { id: "g", de: "A", a: 3, pallets: 14 }, { id: "z", de: "A", a: null }];
const o = (id: string) => TODAS.find((x) => x.id === id)!;
const entrada = (ids: string[]): EntradaDeOptimizar => {
  const f = ids.flatMap((id) => [["P", o(id)], ["D", o(id)]] as ["P" | "D", O][]);
  return {
    paradas: f.map(([t, x]): ParadaDeLaLista => (t === "P" ? { tipo: "P", ordenes: [x.id], tienda: x.de } : { tipo: "D", orden: x.id })),
    puntos: f.map(([t, x]) => (t === "P" ? TIENDAS[x.de] : x.a == null ? null : en(x.a))), cambios: f.map(([t, x]) => (t === "P" ? 1 : -1) * (x.pallets ?? 2)),
    servicios: f.map(() => 10), base: TIENDAS.A, capacidad: 10, salidaMin: 480,
  };
};
const nueva = (id: string) => ({ id, filas: entrada([id]) });
const texto = (l: readonly ParadaDeLaLista[]) => l.map((p) => (p.tipo === "P" ? "P" + p.ordenes.join("+") : "D" + p.orden)).join(" ");
/** Lo que la pantalla vuelve a leer, solo con los números guardados. */
const releida = (l: readonly ParadaDeLaLista[]) => {
  const e = escrituraDeLaLista(l, 0);
  return lecturaDeLaRuta(e.ids.map((id, i) => ({ id, store: o(id).de, est_pallets: o(id).pallets ?? 2, route_seq: puestoEn(0, i), pickup_seq: e.pickupSeqById[id] ?? null, load_no: null })).reverse(), 10, null).paradas;
};
const suelta = (l: readonly ParadaDeLaLista[]) => l.flatMap((p) => (p.tipo === "P" ? p.ordenes.map((x) => "P" + x) : ["D" + p.orden])).join(" ");

describe("meter una orden: lo prometido es lo escrito", () => {
  const ruta = entrada(["1", "2"]);
  const r = colocaEnLaRuta({ ruta, nuevas: [nueva("n")], antesDe: SIN_RELEVOS });
  it("la de otra tienda cuenta el viaje a recogerla (no «+0.0 mi»), y es lo que la ruta crece de verdad", () => {
    const x = r.colocadas[0].r;
    expect(x.millasExtra).toBeGreaterThan(5);
    expect(x.millasExtra).toBeCloseTo((mideLaLista(x.entrada).centiMillas - mideLaLista(ruta).centiMillas) / 100, 5);
  });
  it("lo guardado, leído otra vez, son las mismas paradas en el mismo orden", () => { expect(suelta(releida(r.paradas))).toBe(suelta(r.paradas)); });
  it("lo que ya estaba no se mueve (D-1201)", () => { expect(texto(r.paradas.filter((p) => ruta.paradas.includes(p)))).toBe(texto(ruta.paradas)); });
  it("el coste del recuadro es la misma cuenta: las mismas paradas y las mismas millas", () => {
    const c = costeConCadaChofer({ nuevas: [nueva("n"), nueva("m")], choferes: [{ clave: "Ana", ruta }] })[0];
    const dos = colocaEnLaRuta({ ruta, nuevas: [nueva("n"), nueva("m")], antesDe: SIN_RELEVOS });
    expect(texto(c.paradas!)).toBe(texto(dos.paradas));
    expect(c.millasExtra).toBeCloseTo(dos.colocadas.reduce((s, x) => s + x.r.millasExtra, 0), 1);
  });
});

describe("la que no cabe va al final, y se dice por qué", () => {
  it("14 pallets en un camión de 10: al final, y la otra entra como si ella no estuviera", () => {
    const ruta = entrada(["1"]);
    const r = colocaEnLaRuta({ ruta, nuevas: [nueva("g"), nueva("2")], antesDe: SIN_RELEVOS });
    expect(r.alFinal.map((x) => x.id)).toEqual(["g"]);
    expect(r.alFinal[0].claves).toContain("orden_mayor_que_el_camion");
    expect(texto(r.paradas).endsWith("Pg Dg")).toBe(true);
    expect(texto(r.paradas.slice(0, -2))).toBe(texto(colocaEnLaRuta({ ruta, nuevas: [nueva("2")], antesDe: SIN_RELEVOS }).paradas));
  });
  it("sin punto en el mapa: al final", () => { expect(colocaEnLaRuta({ ruta: entrada(["1"]), nuevas: [nueva("z")], antesDe: SIN_RELEVOS }).alFinal).toEqual([{ id: "z", claves: ["sin_punto"] }]); });
});

it("el aviso dice dónde recoge, qué entrega es y lo que añade", () => {
  const r = colocaEnLaRuta({ ruta: entrada(["1", "2"]), nuevas: [nueva("n")], antesDe: SIN_RELEVOS });
  const a = avisoDelPar({ id: "n", ruta: "Ana", tienda: "B", r: r.colocadas[0].r, paradas: r.paradas, nombre: (i) => i });
  expect(a.en).toMatch(/^#n → Ana: picks up at B, delivery 3 of 3 \(after #2\)\. \+\d+\.\d mi, \+\d+ min, nobody new is late\. Straight-line estimate\.$/);
  expect(a.es).toContain("recoge en B");
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { escrituraDeLaLista, type ParadaDeLaLista } from "@/lib/lista-unica";
import { textoDePrevia } from "@/lib/arrastre-de-paradas";
import { loteParaReintentar, planAuto } from "@/lib/auto-optimiza-la-ruta";
import { mideLaLista, type EntradaDeOptimizar } from "@/lib/optimiza-la-ruta";
import { lecturaDeLaRuta } from "@/lib/route-plan/lectura-de-ruta";
import { puestoEn } from "@/lib/mover-parada";
import { colocaEnLaRuta } from "./coloca-en-la-ruta";
import { rutaDetrasDeLaSuya } from "./ruta-a-un-chofer";
import { sueltaEnElNombre } from "./soltar-en-el-nombre";
import { SIN_RELEVOS } from "./relevo-en-la-ruta";

// Mapa inventado: todo en una línea, de oeste a este.
const en = (x: number) => ({ lat: 26, lng: -98 + x * 0.05 });
const TIENDAS: Record<string, { lat: number; lng: number }> = { A: en(0), B: en(5) };
interface O { id: string; de: string; a: number | null; pallets?: number }
const TODAS: O[] = [{ id: "1", de: "A", a: 2 }, { id: "2", de: "A", a: 4 }, { id: "3", de: "A", a: 1 }, { id: "n", de: "B", a: 4.1 }, { id: "g", de: "A", a: 3, pallets: 14 }, { id: "z", de: "A", a: null }];
const o = (id: string) => TODAS.find((x) => x.id === id)!;
const pares = (ids: string[]): ParadaDeLaLista[] => ids.flatMap((id): ParadaDeLaLista[] => [{ tipo: "P", ordenes: [id], tienda: o(id).de }, { tipo: "D", orden: id }]);
const entradaDe = (paradas: readonly ParadaDeLaLista[]): EntradaDeOptimizar => ({
  paradas, puntos: paradas.map((p) => { if (p.tipo === "P") return TIENDAS[o(p.ordenes[0]).de]; const a = o(p.orden).a; return a == null ? null : en(a); }),
  cambios: paradas.map((p) => (p.tipo === "P" ? p.ordenes.reduce((s, x) => s + (o(x).pallets ?? 2), 0) : -(o(p.orden).pallets ?? 2))),
  servicios: paradas.map(() => 10), base: TIENDAS.A, capacidad: 10, salidaMin: 480,
});
const texto = (l: readonly ParadaDeLaLista[]) => l.flatMap((p) => (p.tipo === "P" ? p.ordenes.map((x) => "P" + x) : ["D" + p.orden])).join(" ");
const mi = (l: readonly ParadaDeLaLista[]) => mideLaLista(entradaDe(l)).centiMillas / 100;
const releida = (l: readonly ParadaDeLaLista[]) => {
  const e = escrituraDeLaLista(l, 0);
  return lecturaDeLaRuta(e.ids.map((id, i) => ({ id, store: o(id).de, est_pallets: o(id).pallets ?? 2, route_seq: puestoEn(0, i), pickup_seq: e.pickupSeqById[id] ?? null, load_no: null })).reverse(), 10, null).paradas;
};
const suelta = (movida: string, destino: string[], origen: string[] | null) => sueltaEnElNombre({
  movida, ruta: entradaDe(pares(destino.filter((x) => x !== movida))), nueva: { id: movida, filas: entradaDe(pares([movida])) }, conLaLista: entradaDe, antesDe: SIN_RELEVOS,
  listaDeAhora: origen ? null : pares(destino), origen: origen && { antes: entradaDe(pares(origen)), despues: entradaDe(pares(origen.filter((x) => x !== movida))) },
});

describe("soltar en el nombre de un chofer («📅 Horario»)", () => {
  it("escribe lo mismo que «Mejor lugar» y cuenta el viaje a recogerla", () => {
    const r = suelta("n", ["1", "2"], ["3", "n"]);
    const boton = colocaEnLaRuta({ ruta: entradaDe(pares(["1", "2"])), nuevas: [{ id: "n", filas: entradaDe(pares(["n"])) }], antesDe: SIN_RELEVOS });
    expect(r.ok && texto(r.colocacion.paradas)).toBe(texto(boton.paradas));
    expect(r.ok && r.colocacion.colocadas[0].r.millasExtra).toBeGreaterThan(5);
  });
  it("la previa es lo que cambian las DOS rutas, y lo guardado, leído otra vez, son esas paradas", () => {
    const r = suelta("n", ["1", "2"], ["3", "n"]);
    if (!r.ok) throw new Error("no se colocó");
    const l = r.colocacion.paradas;
    expect(r.previa.millasExtra).toBeCloseTo(mi(l) - mi(pares(["1", "2"])) + mi(pares(["3"])) - mi(pares(["3", "n"])), 5);
    expect(texto(releida(l))).toBe(texto(l));
    expect(l.filter((p) => p.tipo === "D").map((p) => p.tipo === "D" && p.orden).indexOf("n")).toBe(r.puesto);
  });
  it("sobre su propio chofer: las demás no se mueven, y si ya estaba en su sitio no es un movimiento", () => {
    const r = suelta("3", ["1", "2", "3"], null);
    if (!r.ok) throw new Error("no se colocó");
    expect(texto(r.colocacion.paradas.filter((p) => (p.tipo === "D" ? p.orden !== "3" : p.ordenes[0] !== "3")))).toBe("P1 D1 P2 D2");
    expect(r.previa.millasExtra).toBeCloseTo(mi(r.colocacion.paradas) - mi(pares(["1", "2", "3"])), 5);
    const otra = sueltaEnElNombre({ movida: "3", ruta: entradaDe(pares(["1", "2"])), nueva: { id: "3", filas: entradaDe(pares(["3"])) }, conLaLista: entradaDe, listaDeAhora: r.colocacion.paradas, origen: null, antesDe: SIN_RELEVOS });
    expect(otra).toEqual({ ok: false, motivo: "sin_cambio" });
  });
  it("sin punto no se coloca; la que no cabe va al final con su regla", () => {
    expect(suelta("z", ["1"], ["z"])).toEqual({ ok: false, motivo: "sin_punto" });
    const g = suelta("g", ["1"], ["g"]);
    expect(g.ok && g.colocacion.alFinal[0].claves).toContain("orden_mayor_que_el_camion");
    expect(g.ok && texto(g.colocacion.paradas)).toBe("P1 D1 Pg Dg");
    expect(g.ok && textoDePrevia(g.previa, (id) => id).en).toMatch(/^⚠ at the end: (?!.*_)/);
  });
});

describe("«Asignar ruta a…»: detrás de las suyas y en su orden, que es lo que dice el aviso", () => {
  const lista = rutaDetrasDeLaSuya(pares(["1", "2"]), pares(["n", "3"]), SIN_RELEVOS);
  it("lo guardado, leído otra vez, es esa lista", () => {
    expect(texto(lista)).toBe("P1 D1 P2 D2 Pn Dn P3 D3");
    expect(texto(releida(lista))).toBe(texto(lista));
  });
  it("colocarlas otra vez, como se hacía, daba OTRA ruta: por eso no se hace", () => {
    const otra = colocaEnLaRuta({ ruta: entradaDe(pares(["1", "2"])), nuevas: ["n", "3"].map((id) => ({ id, filas: entradaDe(pares([id])) })), antesDe: SIN_RELEVOS });
    expect(texto(otra.paradas)).not.toBe(texto(lista));
  });
});

describe("«↻ reintentar» sin último lote (D-1201)", () => {
  const ruta = [{ id: "a", route_seq: 0 }, { id: "b", route_seq: 1 }, { id: "c", route_seq: null }, { id: "d", route_seq: null, route_fixed: true }];
  const plan = (lote: { ordenes: string[] } | null) => lote && planAuto({ bloqueada: false, pendientes: ruta, delLote: lote.ordenes, huellaAhora: "x", guardado: { estado: "fallo", huella: null } });
  it("solo coloca las que no tienen puesto; nunca las que ya lo tienen", () => {
    expect(plan(loteParaReintentar(undefined, ruta))).toEqual({ que: "insertar", nuevas: ["c"] });
  });
  it("con todo en su puesto no hace nada", () => { expect(loteParaReintentar(undefined, ruta.slice(0, 2))).toBeNull(); });
  it("con el último lote, ese mismo lote", () => { expect(loteParaReintentar({ ordenes: ["b"], colocadas: ["c"] }, ruta)).toEqual({ ordenes: ["b"], colocadas: ["c"] }); });
});

describe("la pantalla lo usa", () => {
  const pagina = readFileSync(join(process.cwd(), "src/app/(app)/routes/page.tsx"), "utf8").split("\r\n").join("\n");
  const cuerpo = (desde: string) => { const i = pagina.indexOf(desde); expect(i, desde).toBeGreaterThan(-1); return pagina.slice(i, pagina.indexOf("\n  };\n", i)); };
  it("«Asignar ruta a…» guarda la lista una vez, no la vuelve a colocar y no quita la ruta temporal si falla", () => {
    const c = cuerpo("  const assignRouteToDriver = async (");
    expect(c).not.toContain("trasAsignar(");
    expect(c).toContain("cierraSinRecolocar(driver,");
    expect(c).toMatch(/if \(!\(await guardaLaLista\(.*stops\)\)\) \{[^}]*return;/);
    expect(c.indexOf("guardaLaLista(")).toBeLessThan(c.indexOf("removeBucket(bucket)"));
  });
  it("reintentar pide el lote a `loteParaReintentar`", () => {
    expect(cuerpo("  const reintentaAuto = (")).toContain("loteParaReintentar(ultimoLoteAuto.current.get(laneKey), byDriver.get(laneKey) ?? [])");
  });
  it("soltar en el nombre guarda la lista de la vista previa y la fija 📌 (D-1184)", () => {
    const c = cuerpo("  const guardaPorNombre = async (");
    expect(c).toContain("const { paradas: lista, colocadas, alFinal } = r.colocacion;");
    expect(c).toContain("await guardaLaLista(laneKey, todas, lista,");
    expect(c).toContain("fijaLasMovidas([d.id]);"); // D-1184: lo movido en el horario queda fijado
    expect(c).toContain("{ colocadasAMano: [d.id] }");
  });
});

import { describe, expect, it } from "vitest";
import { escrituraDeLaLista } from "@/lib/lista-unica";
import { listaDeLasParadas, paradasDeLaLista } from "@/lib/reparto-desde-el-gestor";
import { PARAMETROS_POR_DEFECTO, evaluaPlan } from "@/lib/route-engine/evalua";
import { reparteEntre } from "@/lib/route-engine/reparte-entre";
import type { ChoferEntrada, Matriz, OrdenEntrada, ParadaRef } from "@/lib/route-engine/types";
import { lecturaDeLaRuta } from "@/lib/route-plan/lectura-de-ruta";
import { puestoEn } from "@/lib/mover-parada";

// «Asignar a…» varios (D-474): lo que enseña la confirmación es lo que queda guardado. Se reparte con el motor, se escribe
// como lo escribe la pantalla y se vuelve a LEER de los números guardados: mismo orden y mismas millas. Mapa inventado.
const PUNTOS: Record<string, [number, number]> = {
  "tienda:norte": [0, 20], "tienda:sur": [0, 0],
  "orden:a": [2, 22], "orden:b": [3, 1], "orden:c": [-3, 18], "orden:d": [-2, 3], "orden:e": [1, 12], "orden:f": [4, 24],
};
const matriz: Matriz = Object.fromEntries(Object.entries(PUNTOS).map(([a, p]) => [a, Object.fromEntries(Object.entries(PUNTOS).filter(([b]) => b !== a).map(([b, q]) => {
  const millas = Math.round(Math.hypot(p[0] - q[0], p[1] - q[1]) * 100) / 100;
  return [b, { millas, minutos: Math.round(millas * 2) }];
}))]));
const orden = (id: string, origen: string): OrdenEntrada => ({ id, codigo: id, entrada: "2026-01-10 0800", origen: `tienda:${origen}`, destino: `orden:${id}`, pallets: 2, ventana: null, servicioRecogidaMin: 5, servicioEntregaMin: 10, choferFijado: null });
const chofer = (id: string, base: string): ChoferEntrada => ({ id, nombre: id, base: `tienda:${base}`, capacidad: 10, entrada: 480, salida: 1050, vuelveABase: true });
const ordenes = [orden("a", "norte"), orden("b", "sur"), orden("c", "sur"), orden("d", "norte"), orden("e", "sur"), orden("f", "norte")];
const choferes = [chofer("ana", "norte"), chofer("beto", "sur")];
const parametros = PARAMETROS_POR_DEFECTO;

/** Lo que la pantalla lee después de guardar, solo con los números escritos en cada orden. */
const releida = (paradas: readonly ParadaRef[], desde: number): ParadaRef[] => {
  const e = escrituraDeLaLista(listaDeLasParadas(paradas, (id) => ordenes.find((o) => o.id === id)!.origen), desde);
  const filas = e.ids.map((id, i) => ({ id, route_seq: puestoEn(desde, i), load_no: null, pickup_seq: e.pickupSeqById[id] ?? null, est_pallets: 2, actual_pallets: null, store: ordenes.find((o) => o.id === id)!.origen }));
  return paradasDeLaLista(lecturaDeLaRuta([...filas].reverse(), 10, null).paradas);
};
const millas = (c: string, paradas: readonly ParadaRef[]) => evaluaPlan({ secuencias: { [c]: paradas }, ordenes, choferes: choferes.filter((x) => x.id === c), matriz, parametros }).rutas[0].millas;

describe("«Asignar a…» varios: lo prometido es lo guardado", () => {
  const r = reparteEntre({ entrada: { ordenes, choferes, matriz }, parametros, seleccionadas: ["c", "d", "e", "f"], elegidos: ["ana", "beto"],
    yaLlevan: { ana: [{ orden: "a", tipo: "P" }, { orden: "a", tipo: "D" }], beto: [{ orden: "b", tipo: "P" }, { orden: "b", tipo: "D" }] } });
  it("el motor reparte las cuatro", () => { expect(r.rutas.flatMap((x) => x.nuevas).sort()).toEqual(["c", "d", "e", "f"]); });
  it.each([0, 3])("numerando desde %i: el mismo orden de paradas y las mismas millas que la confirmación", (desde) => {
    for (const ruta of r.rutas) {
      const guardada = releida(ruta.paradas, desde);
      expect(guardada).toEqual(ruta.paradas);
      expect(millas(ruta.chofer, guardada)).toBeCloseTo(ruta.ruta.millas, 5);
    }
  });
});

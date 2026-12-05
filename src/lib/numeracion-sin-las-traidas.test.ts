import { describe, expect, it } from "vitest";
import { numeracionConHechas, numeracionSinLasTraidas, puestoEn } from "./mover-parada";
import { escrituraDeLaLista, listaConOrdenesEn, listaDelChofer, type ParadaDeLaLista } from "./lista-unica";

// Junta del 4 dic (Roberto): «sometimes you put it and it goes like somewhere in the middle». Una orden que llega de otro
// chofer trae su route_seq viejo; no debe contar como puesto de la ruta a la que llega.
describe("numeracionSinLasTraidas", () => {
  const hechas = [{ route_seq: 3 }, { route_seq: 4 }, { route_seq: 5 }];
  const propias = [{ id: "a", route_seq: 6 }, { id: "b", route_seq: 7 }, { id: "c", route_seq: 8 }];
  const traida = { id: "x", route_seq: 2 };   // su puesto en la ruta de OTRO chofer
  const lista: ParadaDeLaLista[] = listaConOrdenesEn(
    [{ tipo: "P", ordenes: ["a"], tienda: "t" }, { tipo: "D", orden: "a" }, { tipo: "P", ordenes: ["b"], tienda: "t" }, { tipo: "D", orden: "b" }, { tipo: "P", ordenes: ["c"], tienda: "t" }, { tipo: "D", orden: "c" }],
    [{ id: "x", store: "t" }], null,
  );

  it("antes: el puesto viejo de la que llega se colaba y una pendiente quedaba por debajo de las entregadas", () => {
    const n = numeracionConHechas(hechas, [...propias, traida]);
    const e = escrituraDeLaLista(lista, n);
    expect(puestoEn(n, e.ids.indexOf("a"))).toBe(2);   // «a» en medio de lo hecho (3, 4, 5): el bug
  });

  it("ahora: las propias conservan sus puestos y la que llega va detrás, nunca por debajo de lo hecho", () => {
    const n = numeracionSinLasTraidas([...propias, traida], [traida], (s) => numeracionConHechas(hechas, s));
    const e = escrituraDeLaLista(lista, n);
    const seqs = e.ids.map((_, i) => puestoEn(n, i));
    expect(seqs).toEqual([6, 7, 8, 9]);
    expect(Math.min(...seqs)).toBeGreaterThan(5);
    // Y se lee de vuelta en el mismo orden en que se soltó.
    const ordenes = e.ids.map((id, i) => ({ id, store: "t", route_seq: seqs[i], pickup_seq: e.pickupSeqById[id] }));
    expect(listaDelChofer(ordenes, 99).map((p) => (p.tipo === "P" ? "P" + p.ordenes[0] : "D" + p.orden))).toEqual(["Pa", "Da", "Pb", "Db", "Pc", "Dc", "Px", "Dx"]);
  });

  it("soltada en medio, la que llega toma ese sitio y las propias siguen sin bajar de lo hecho", () => {
    const enMedio = listaConOrdenesEn(lista.filter((p) => (p.tipo === "P" ? p.ordenes[0] !== "x" : p.orden !== "x")), [{ id: "x", store: "t" }], 2);
    const n = numeracionSinLasTraidas([...propias, traida], [traida], (s) => numeracionConHechas(hechas, s));
    const e = escrituraDeLaLista(enMedio, n);
    expect(e.ids).toEqual(["a", "x", "b", "c"]);
    expect(e.ids.map((_, i) => puestoEn(n, i))).toEqual([6, 7, 8, 9]);
  });

  it("sin traídas no cambia nada", () => {
    const n1 = numeracionConHechas(hechas, propias);
    const n2 = numeracionSinLasTraidas(propias, [], (s) => numeracionConHechas(hechas, s));
    expect(n2).toEqual(n1);
  });
});

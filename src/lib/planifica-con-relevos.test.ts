import { describe, expect, it } from "vitest";
import { evaluaPlan, PARAMETROS_POR_DEFECTO, planifica, type ChoferEntrada, type Entrada, type OrdenEntrada, type ParadaRef } from "./route-engine";
import { entradaConEsperas, evaluaConRelevos, ORDENES_PARA_PROBAR_TODAS, planificaConRelevos } from "./planifica-con-relevos";
import { numerosConRelevo } from "./route-plan/entrada";

/** El plan con relevos (D-NEXT, extiende D-994). Puntos en una recta inventada: un minuto por unidad. */
const SITIOS: Record<string, number> = { centro: 0, este: 40, oeste: -40, x: 20, y: 60, z: -20 };
const matriz = Object.fromEntries(Object.keys(SITIOS).map((a) => [a, Object.fromEntries(Object.keys(SITIOS).filter((b) => b !== a).map((b) => [b, { minutos: Math.abs(SITIOS[a] - SITIOS[b]), millas: Math.abs(SITIOS[a] - SITIOS[b]) }]))]));
const o = (id: string, origen: string, destino: string, extra: Partial<OrdenEntrada> = {}): OrdenEntrada => ({ id, origen, destino, pallets: 2, ventana: null, servicioRecogidaMin: 10, servicioEntregaMin: 10, ...extra });
const c = (id: string, extra: Partial<ChoferEntrada> = {}): ChoferEntrada => ({ id, nombre: id, base: "centro", capacidad: 10, entrada: 480, salida: 1200, vuelveABase: true, ...extra });
const P = (orden: string): ParadaRef => ({ orden, tipo: "P" }), D = (orden: string): ParadaRef => ({ orden, tipo: "D" });
const par = { ...PARAMETROS_POR_DEFECTO };
const hora = (r: { rutas: { paradas: { orden: string; tipo: string; llegada: number; inicioServicio: number }[] }[] }, tipo: string, id: string) => { const p = r.rutas.flatMap((x) => x.paradas).filter((x) => x.tipo === tipo && x.orden.split("#")[0] === id); return tipo === "P" ? Math.min(...p.map((x) => x.inicioServicio)) : Math.max(...p.map((x) => x.llegada)); };

describe("evaluaConRelevos: las horas salen de ESTAS rutas", () => {
  const entrada: Entrada = { ordenes: [o("a", "este", "centro"), o("b", "centro", "oeste"), o("b2", "oeste", "z")], choferes: [c("c1"), c("c2"), c("c3")], matriz, relevos: [{ paso: "b", anterior: "a" }, { paso: "b2", anterior: "b" }] };
  const sec = { c1: [P("b"), D("b")], c2: [P("a"), D("a")], c3: [P("b2"), D("b2")] };
  it("una cadena a → b → c, cada paso con otro chofer: cada uno espera al anterior", () => {
    const r = evaluaConRelevos(entrada, sec, par);
    expect(hora(r, "P", "b")).toBe(hora(r, "D", "a") + 60);
    expect(hora(r, "P", "b2")).toBe(hora(r, "D", "b") + 60);
    expect(r.relevos).toBeUndefined();
    // Lo que se guarda lleva las esperas escritas: evaluarlo a secas da las mismas horas.
    const g = entradaConEsperas(entrada, sec, par);
    expect(evaluaPlan({ secuencias: sec, ordenes: g.ordenes, choferes: g.choferes, matriz, parametros: par }).rutas).toEqual(r.rutas);
    // Y una espera vieja no cuenta: se mide otra vez.
    expect(evaluaConRelevos({ ...entrada, ordenes: entrada.ordenes.map((x) => (x.id === "b" ? { ...x, recogidaDesde: 1100 } : x)) }, sec, par)).toEqual(r);
  });
  it("dos rutas que se esperan la una a la otra no se cuelgan: se suelta una y se avisa", () => {
    const cruzada: Entrada = { ...entrada, ordenes: [o("a", "este", "centro"), o("b", "centro", "oeste"), o("k", "este", "centro"), o("m", "centro", "z")], relevos: [{ paso: "b", anterior: "a" }, { paso: "m", anterior: "k" }] };
    const r = evaluaConRelevos(cruzada, { c1: [P("b"), D("b"), P("k"), D("k")], c2: [P("m"), D("m"), P("a"), D("a")] }, par);
    expect(r.relevos).toHaveLength(1);
    expect(r.relevos![0].paso).toBe("b");
    expect(hora(r, "P", "m")).toBe(hora(r, "D", "k") + 60);
  });
  it("un a repartido en cargas ha llegado cuando llega la ÚLTIMA", () => {
    const grande: Entrada = { ...entrada, ordenes: [o("a", "este", "centro", { pallets: 15 }), o("b", "centro", "oeste")], choferes: [c("c1"), c("c2")], relevos: [{ paso: "b", anterior: "a" }] };
    const r = evaluaConRelevos(grande, { c1: [P("b"), D("b")], c2: [P("a#a"), D("a#a"), P("a#b"), D("a#b")] }, par);
    expect(hora(r, "P", "b")).toBe(hora(r, "D", "a") + 60);
  });
});

describe("planificaConRelevos", () => {
  const relevos = [{ paso: "b", anterior: "a" }];
  for (const aFondo of [false, true]) {
    it(`sin relevos, o con todos en su sitio, es el plan del motor${aFondo ? " (a fondo)" : ""}`, () => {
      const e: Entrada = { ordenes: [o("a", "este", "centro"), o("x1", "centro", "x"), o("y1", "centro", "y")], choferes: [c("c1"), c("c2")], matriz };
      expect(planificaConRelevos(e, { ...par, aFondo })).toEqual(planifica(e, { ...par, aFondo }));
      const tarde: Entrada = { ...e, ordenes: [...e.ordenes, o("b", "centro", "oeste", { ventana: [900, 1000], estrecha: true, choferFijado: "c2" })], choferes: [c("c1"), c("c2", { entrada: 850 })], relevos };
      tarde.ordenes[0].choferFijado = "c1";
      expect(planificaConRelevos(tarde, { ...par, aFondo })).toEqual(planifica(tarde, { ...par, aFondo }));
    });
    it(`el b que salía al revés entra después del a, con uno o dos choferes${aFondo ? " (a fondo)" : ""}`, () => {
      const e: Entrada = { ordenes: [o("a", "este", "centro"), o("b", "centro", "x")], choferes: [c("c1")], matriz, relevos };
      expect(hora(planifica(e, par), "P", "b")).toBeLessThan(hora(planifica(e, par), "D", "a"));
      for (const choferes of [[c("c1")], [c("c1"), c("c2")]]) {
        const r = planificaConRelevos({ ...e, choferes }, { ...par, aFondo });
        expect(r.sinAsignar).toEqual([]);
        expect(hora(r, "P", "b")).toBeGreaterThanOrEqual(hora(r, "D", "a") + 60);
        expect(r.relevos).toBeUndefined();
      }
    });
  }
  it("en un día grande (sin probar todas las citas) también", () => {
    const e: Entrada = { ordenes: [o("a", "este", "centro"), o("b", "centro", "x"), ...Array.from({ length: ORDENES_PARA_PROBAR_TODAS }, (_, i) => o(`n${i}`, "centro", ["x", "y", "z"][i % 3], { pallets: 1, servicioRecogidaMin: 1, servicioEntregaMin: 2 }))], choferes: [c("c1"), c("c2")], matriz, relevos };
    const r = planificaConRelevos(e, par);
    expect(r.sinAsignar).toEqual([]);
    expect(hora(r, "P", "b")).toBeGreaterThanOrEqual(hora(r, "D", "a") + 60);
  });
  // Hasta la revisión del 2026-12-22 el b salía igual, con aviso: se mandaba un camión por una carga que no iba a llegar.
  it("si el a es de este día y no cabe en el plan, el b se queda fuera con él; si el a no es de los que se planifican, el b va y se avisa", () => {
    const r = planificaConRelevos({ ordenes: [o("a", "este", "centro", { pallets: 2, requisitos: ["grúa"] }), o("b", "centro", "x")], choferes: [c("c1")], matriz, relevos }, par);
    expect(r.sinAsignar.map((s) => [s.orden, s.motivo])).toEqual([["a", "falta_requisito"], ["b", "espera_al_relevo"]]);
    expect(r.relevos).toBeUndefined();
    const enCamino = planificaConRelevos({ ordenes: [o("b", "centro", "x")], choferes: [c("c1")], matriz, relevos }, par);
    expect(enCamino.sinAsignar).toEqual([]);
    expect(enCamino.relevos).toEqual([{ paso: "b", anterior: "a", recogida: 480, llegadaDelAnterior: null }]);
  });
});

it("solo se pregunta por los relevos si hay un paso b", () => {
  expect(numerosConRelevo([{ order_no: 7, relay_step: 1 }, { order_no: 9, relay_step: null }])).toEqual([]);
  expect(numerosConRelevo([{ order_no: 9, relay_step: 2 }, { order_no: 7, relay_step: 2 }, { order_no: 9, relay_step: 3 }])).toEqual([7, 9]);
});

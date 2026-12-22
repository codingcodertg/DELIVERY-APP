import { describe, expect, it } from "vitest";
import { insertaElPar } from "@/lib/inserta-el-par";
import { escrituraDeLaLista, type ParadaDeLaLista } from "@/lib/lista-unica";
import { puestoEn } from "@/lib/mover-parada";
import { mideLaLista, type EntradaDeOptimizar } from "@/lib/optimiza-la-ruta";
import { MARGEN_DEL_RELEVO_MIN } from "@/lib/relevo-a-tiempo";
import { PARAMETROS_POR_DEFECTO, reparteEntre, type PeticionDeReparto } from "@/lib/route-engine";
import { TOLERANCIA_DE_PASO } from "@/lib/route-engine/de-paso";
import { forzaLasQueNoCaben, listaDeLasParadas } from "@/lib/reparto-desde-el-gestor";
import { colocaEnLaRuta } from "./coloca-en-la-ruta";
import { costeConElChofer } from "./coste-en-el-recuadro";
import { rutaDetrasDeLaSuya } from "./ruta-a-un-chofer";
import { conLosRelevosEnOrden, desdeCuando, insertaElParAntesDe, relevosAlReves } from "./relevo-en-la-ruta";
import { sueltaEnElNombre } from "./soltar-en-el-nombre";
import { repartoConRelevosEnOrden } from "./relevo-en-el-reparto";

/** Relevos inventados: a lleva la carga de S1 a S2; b la recoge en S2 y va al cliente. Las rutas al azar son las de la revisión. */
type Pt = { lat: number; lng: number };
const en = (x: number, y = 0): Pt => ({ lat: 40 + y * 0.05, lng: -100 + x * 0.05 });
interface O { id: string; de: string; p: Pt; a: Pt; pallets: number; w: [number, number] | null }
const filas = (f: ["P" | "D", O][]): EntradaDeOptimizar => ({
  paradas: f.map(([t, o]): ParadaDeLaLista => (t === "P" ? { tipo: "P", ordenes: [o.id], tienda: o.de } : { tipo: "D", orden: o.id })),
  puntos: f.map(([t, o]) => (t === "P" ? o.p : o.a)), cambios: f.map(([t, o]) => (t === "P" ? o.pallets : -o.pallets)),
  ventanas: f.map(([t, o]) => (t === "D" && o.w ? { abre: o.w[0], cierra: o.w[1], estrecha: true } : null)),
  servicios: f.map(() => 10), base: en(0), capacidad: 10, salidaMin: 480,
});
const par = (o: O): ["P" | "D", O][] => [["P", o], ["D", o]];
const nueva = (o: O) => ({ id: o.id, filas: filas(par(o)) });
const AB = new Map([["b", "a"]]);
const claves = (l: readonly ParadaDeLaLista[]) => l.flatMap((p) => (p.tipo === "P" ? p.ordenes.map((x) => "P" + x) : ["D" + p.orden]));
/** Lo ESCRITO: la recogida de b va detrás de la entrega de a, también con los números guardados. */
const enOrden = (l: readonly ParadaDeLaLista[]) => {
  const e = escrituraDeLaLista(l, 0);
  return e.pickupSeqById.b > puestoEn(0, e.ids.indexOf("a")) && !relevosAlReves(l, AB).length;
};
let s = 3;
const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
const donde = () => en(rnd() * 10, rnd() * 5);
const relevo = (pallets = 2) => {
  const S1 = donde(), S2 = donde(), C = donde();
  return { a: { id: "a", de: "S1", p: S1, a: S2, pallets, w: null } as O, b: { id: "b", de: "S2", p: S2, a: C, pallets, w: rnd() < 0.5 ? [510, 600] : null } as O };
};
const deRelleno = (n: number): O[] => Array.from({ length: n }, (_, i) => ({ id: "r" + i, de: "T" + i, p: donde(), a: donde(), pallets: 1 + Math.floor(rnd() * 3), w: null }));

describe("400 relevos al azar: b nunca se recoge antes de que a llegue (D-994), sin horas en la ruta", () => {
  it("los dos pasos nuevos, con más paradas o sin ellas", () => {
    s = 3;
    let mal = 0, probadas = 0;
    for (let k = 0; k < 400; k++) {
      const { a, b } = relevo(), ruta = filas(deRelleno(k % 4).flatMap(par));
      const r = colocaEnLaRuta({ ruta, nuevas: k % 2 ? [nueva(a), nueva(b)] : [nueva(b), nueva(a)], antesDe: AB });
      if (!enOrden(r.paradas)) mal++;
      probadas++;
      expect(claves(r.paradas.filter((p) => ruta.paradas.includes(p)))).toEqual(claves(ruta.paradas));
      expect(claves(r.paradas).length).toBe(ruta.paradas.length + 4);
    }
    expect([mal, probadas]).toEqual([0, 400]);
  }, 60_000);
  it("llega a y b ya estaba; llega b y a ya estaba: lo que estaba no se mueve, y el coste es el de lo que se escribe", () => {
    s = 11;
    for (let k = 0; k < 400; k++) {
      const { a, b } = relevo(), otras = deRelleno(k % 4), corte = Math.floor(rnd() * (otras.length + 1));
      const [esta, llega] = k % 2 ? [b, a] : [a, b];
      const ruta = filas([...otras.slice(0, corte), esta, ...otras.slice(corte)].flatMap(par));
      const r = colocaEnLaRuta({ ruta, nuevas: [nueva(llega)], antesDe: AB });
      expect(enOrden(r.paradas), claves(r.paradas).join(" ")).toBe(true);
      expect(claves(r.paradas.filter((p) => ruta.paradas.includes(p)))).toEqual(claves(ruta.paradas));
      const c = costeConElChofer([nueva(llega)], { clave: "x", ruta }, AB);
      if (r.alFinal.length) { expect(c.motivo).not.toBeNull(); continue; }
      const x = r.colocadas[0].r;
      expect(c.millas).toBeCloseTo((mideLaLista(x.entrada).centiMillas - mideLaLista(ruta).centiMillas) / 100, 5);
      expect(claves(x.entrada.paradas)).toEqual(claves(r.paradas));
    }
  }, 60_000);
  it("soltada en el nombre del chofer, y la ruta temporal entera (los dos lados)", () => {
    s = 23;
    for (let k = 0; k < 200; k++) {
      const { a, b } = relevo(), otras = deRelleno(k % 3);
      const [esta, llega] = k % 2 ? [b, a] : [a, b];
      const de = new Map([...otras, a, b].map((o) => [o.id, o]));
      const ruta = filas([...otras, esta].flatMap(par));
      const conLaLista = (l: readonly ParadaDeLaLista[]) => filas(l.map((p) => [p.tipo, de.get(p.tipo === "P" ? p.ordenes[0] : p.orden)!]));
      const r = sueltaEnElNombre({ movida: llega.id, ruta, nueva: nueva(llega), conLaLista, listaDeAhora: null, origen: null, antesDe: AB });
      expect(r.ok && enOrden(r.colocacion.paradas)).toBe(true);
      const entera = rutaDetrasDeLaSuya(ruta.paradas, filas(par(llega)).paradas, AB);
      expect(enOrden(entera)).toBe(true);
      expect(claves(entera.filter((p) => ruta.paradas.includes(p)))).toEqual(claves(ruta.paradas));
    }
  }, 60_000);
});

describe("lo que no cabe", () => {
  const S = en(2), a = (pallets: number): O => ({ id: "a", de: "S1", p: en(0), a: S, pallets, w: null }), b = (pallets: number): O => ({ id: "b", de: "S2", p: S, a: en(5), pallets, w: null });
  it("a no cabe: b va detrás de ella, al final, y se dice", () => {
    const r = colocaEnLaRuta({ ruta: filas([]), nuevas: [nueva(b(2)), nueva(a(14))], antesDe: AB });
    expect(claves(r.paradas)).toEqual(["Pa", "Da", "Pb", "Db"]);
    expect(r.alFinal.map((x) => [x.id, x.claves[x.claves.length - 1]])).toEqual([["a", "orden_mayor_que_el_camion"], ["b", "tras_su_paso_a"]]);
  });
  it("a no cabe y b ya estaba: justo delante de b, no al final", () => {
    const r = colocaEnLaRuta({ ruta: filas(par(b(2))), nuevas: [nueva(a(14))], antesDe: AB });
    expect(claves(r.paradas)).toEqual(["Pa", "Da", "Pb", "Db"]);
    expect(r.alFinal[0].claves).toContain("delante_de_su_paso_b");
  });
  it("tres pasos y el primero no cabe: los otros dos detrás, en orden", () => {
    const c: O = { ...b(2), id: "c", de: "S3", p: en(5), a: en(8) };
    const r = colocaEnLaRuta({ ruta: filas([]), nuevas: [nueva(c), nueva(b(2)), nueva(a(14))], antesDe: new Map([["b", "a"], ["c", "b"]]) });
    expect(claves(r.paradas)).toEqual(["Pa", "Da", "Pb", "Db", "Pc", "Dc"]);
  });
});

describe("la hora de b y el criterio", () => {
  it("espera a que LLEGUE a, más el margen: a mano, 480 + 10 de carga + el viaje + 60", () => {
    const a: O = { id: "a", de: "S1", p: en(0), a: en(4), pallets: 2, w: null };
    const ruta = filas(par(a));
    // Todo lo que dura la ruta sin vuelta a la base, menos los 10 minutos de descargar a.
    const llega = 480 + mideLaLista({ ...ruta, fin: null }).minutos - 10;
    const manejo = mideLaLista({ ...ruta, fin: null }).manejoMin;
    expect(manejo).toBeGreaterThan(5);
    expect(desdeCuando(ruta, "a")).toBe(llega + MARGEN_DEL_RELEVO_MIN);
    // Que vuelva a la base, que haya más paradas detrás, o que descargar tarde más, no cambia cuándo llega.
    const mas = filas([...par(a), ...par({ ...a, id: "z", a: en(9) })]);
    expect(desdeCuando({ ...mas, servicios: [10, 45, 10, 10] }, "a")).toBe(llega + MARGEN_DEL_RELEVO_MIN);
  });
  it("sin tope es, puesto por puesto, `insertaElPar`", () => {
    s = 31;
    for (let k = 0; k < 300; k++) {
      const ruta = filas(deRelleno(1 + (k % 5)).flatMap(par)), n = nueva(relevo(1 + Math.floor(rnd() * 11)).b);
      const x = insertaElPar({ ruta, nueva: n.filas }), y = insertaElParAntesDe({ ruta, nueva: n.filas, hasta: ruta.paradas.length });
      expect(y).toEqual(x);
    }
  }, 60_000);
  it("mueve solo lo que llega; sin nada al revés devuelve la MISMA lista", () => {
    const l = filas([["P", relevo().b]]).paradas;
    expect(conLosRelevosEnOrden(l, new Set(["b"]), AB)).toBe(l);
    const junta: ParadaDeLaLista[] = [{ tipo: "P", ordenes: ["x", "b"], tienda: "S2" }, { tipo: "D", orden: "b" }, { tipo: "D", orden: "x" }, { tipo: "P", ordenes: ["a"], tienda: "S1" }, { tipo: "D", orden: "a" }];
    expect(claves(conLosRelevosEnOrden(junta, new Set(["b"]), AB))).toEqual(["Px", "Dx", "Pa", "Da", "Pb", "Db"]);
    expect(claves(conLosRelevosEnOrden(junta, new Set(["a"]), AB))).toEqual(["Pa", "Da", "Px", "Pb", "Db", "Dx"]);
    expect(conLosRelevosEnOrden(junta, new Set(["x"]), AB)).toBe(junta);
  });
});

describe("«Asignar a varios choferes»: lo que se confirma ya va en orden", () => {
  const peticion = (llevaB: boolean, palletsDeA: number): PeticionDeReparto => {
    const pt: Record<string, Pt> = { "tienda:1": donde(), "tienda:2": donde(), "orden:c": donde(), "orden:r": donde() };
    pt["orden:a"] = pt["tienda:2"]; pt["orden:b"] = pt["orden:c"];
    const nombres = Object.keys(pt);
    const matriz = Object.fromEntries(nombres.map((x) => [x, Object.fromEntries(nombres.filter((y) => y !== x).map((y) => {
      const mi = Math.round(Math.hypot((pt[x].lat - pt[y].lat) * 69, (pt[x].lng - pt[y].lng) * 53) * 100) / 100;
      return [y, { minutos: Math.round(mi * 1.7), millas: mi }];
    }))]));
    const orden = (id: string, origen: string, pallets: number) => ({ id, codigo: id, entrada: "2026-01-10 0800", origen, destino: "orden:" + id, pallets, ventana: null, servicioRecogidaMin: 5, servicioEntregaMin: 10, choferFijado: null });
    return {
      entrada: { ordenes: [orden("a", "tienda:1", palletsDeA), orden("b", "tienda:2", 2), orden("r", "tienda:1", 3)], choferes: [{ id: "ana", nombre: "ANA", base: "tienda:1", capacidad: 10, entrada: 480, salida: 1050, vuelveABase: true }], matriz },
      parametros: { ...PARAMETROS_POR_DEFECTO, dePaso: TOLERANCIA_DE_PASO }, seleccionadas: llevaB ? ["a"] : ["a", "b"], elegidos: ["ana"],
      yaLlevan: { ana: [...(llevaB ? [{ orden: "b", tipo: "P" as const }, { orden: "b", tipo: "D" as const }] : []), { orden: "r", tipo: "P" as const }, { orden: "r", tipo: "D" as const }] },
    };
  };
  it("al azar, también lo forzado por no caber: 0 al revés, y las cifras son las de ese orden", () => {
    s = 41;
    let antes = 0;
    for (let k = 0; k < 120; k++) {
      const p = peticion(k % 2 === 0, k % 3 ? 2 : 9);
      const motor = forzaLasQueNoCaben(reparteEntre(p), p), r = repartoConRelevosEnOrden(motor, p, AB);
      const lista = (x: typeof r) => listaDeLasParadas(x.rutas[0].paradas, () => null);
      if (relevosAlReves(lista(motor), AB).length) antes++; else expect(r).toBe(motor);
      expect(relevosAlReves(lista(r), AB)).toEqual([]);
      // (La que pasa de un camión la mide el motor en partes, «a#b»: aquí no hay ninguna.)
      expect(r.rutas[0].ruta.paradas.map((q) => q.tipo + q.orden)).toEqual(r.rutas[0].paradas.map((q) => q.tipo + q.orden));
    }
    expect(antes).toBeGreaterThan(0); // el motor solo SÍ los dejaba al revés
  }, 60_000);
});

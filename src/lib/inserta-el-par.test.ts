import { describe, expect, it } from "vitest";
import { violacionesNuevas } from "./auto-optimiza-la-ruta";
import { conLasEsperas, costeConCadaChofer, insertaElPar, insertaVarias, ordenaPorCoste, sinLaOrden, type OrdenPorColocar } from "./inserta-el-par";
import type { ParadaDeLaLista } from "./lista-unica";
import { mideLaLista, type EntradaDeOptimizar } from "./optimiza-la-ruta";
import { entradaEnOrden, reglasDeLaEntrada } from "./optimiza-sin-empeorar";

/** Todo inventado: una carretera recta; el número es la posición (0.1 grados de longitud cada uno). */
const en = (x: number, y = 0) => ({ lat: 40 + y * 0.1, lng: -100 + x * 0.1 });
const TIENDAS: Record<string, { lat: number; lng: number }> = { A: en(0), B: en(5), C: en(9) };
interface O { id: string; de: string; a: string | { lat: number; lng: number } | null; pallets?: number; hasta?: number; recogida?: boolean }
function entrada(ordenes: O[], filas?: string[], mas: Partial<EntradaDeOptimizar> = {}): EntradaDeOptimizar {
  const f = filas ?? ordenes.flatMap((o) => (o.recogida ? ["D" + o.id] : ["P" + o.id, "D" + o.id]));
  const de = (x: string) => ordenes.find((o) => o.id === x.slice(1))!;
  return {
    paradas: f.map((x): ParadaDeLaLista => (x[0] === "P" ? { tipo: "P", ordenes: [x.slice(1)], tienda: de(x).de } : { tipo: "D", orden: x.slice(1) })),
    puntos: f.map((x) => { const o = de(x); return x[0] === "P" ? TIENDAS[o.de] ?? null : typeof o.a === "string" ? TIENDAS[o.a] : o.a; }),
    cambios: f.map((x) => (x[0] === "P" ? 1 : -1) * (de(x).pallets ?? 1)),
    ventanas: f.map((x) => (x[0] === "D" ? { abre: 480, cierra: de(x).hasta ?? 1080, estrecha: false } : null)),
    servicios: f.map((x) => (x[0] === "P" ? 1 : 12)), cargasFijas: f.map((x) => (x[0] === "P" ? 18 : null)),
    base: TIENDAS.A, capacidad: 10, salidaMin: 480, ...mas,
  };
}
const nueva = (o: O): OrdenPorColocar => ({ id: o.id, filas: entrada([o]) });
const texto = (l: readonly ParadaDeLaLista[]) => l.map((p) => (p.tipo === "P" ? "P" + p.ordenes.join("") : "D" + p.orden)).join(" ");
const mete = (ruta: EntradaDeOptimizar, o: O, filasFijas?: number) => {
  const r = insertaElPar({ ruta, nueva: nueva(o).filas, filasFijas });
  if (!r.ok) throw new Error(r.motivo);
  return r;
};

describe("insertaElPar: la recogida también se paga y también se elige", () => {
  it("una orden que se recoge en otra tienda dice las millas de ir por ella, no +0.0", () => {
    // La ruta pasa por 2; la nueva se entrega ahí mismo, pero se recoge en B (5).
    const r = mete(entrada([{ id: "1", de: "A", a: en(2) }]), { id: "n", de: "B", a: en(2.1) });
    expect(r.millasExtra).toBeGreaterThan(30);
    expect(r.millasExtra).toBeCloseTo(r.despues.millas - r.antes.millas, 0);
    expect(r.cabe).toBe(true);
  });
  it("si la ruta ya visita esa tienda, se recoge en esa visita, sin una segunda parada", () => {
    const ruta = entrada([{ id: "1", de: "B", a: en(8) }]);
    const r = mete(ruta, { id: "n", de: "B", a: en(8.5) });
    expect(r.enVisitaExistente).toBe(true);
    expect(texto(r.paradas).split(" ").slice(0, 2).sort()).toEqual(["P1", "Pn"]);
  });
  it("lo que ya estaba no cambia de orden, y la entrada no se toca", () => {
    const ruta = entrada([{ id: "1", de: "A", a: en(7) }, { id: "2", de: "B", a: en(1) }, { id: "3", de: "A", a: en(3) }]);
    const copia = JSON.stringify(ruta);
    const r = mete(ruta, { id: "n", de: "C", a: en(4) });
    expect(texto(r.paradas.filter((p) => ruta.paradas.includes(p)))).toBe(texto(ruta.paradas));
    expect(JSON.stringify(ruta)).toBe(copia);
  });
  it("lleno a bordo: no se mete donde se pasa de la capacidad", () => {
    const ruta = entrada([{ id: "1", de: "A", a: en(4), pallets: 9 }]);
    const r = mete(ruta, { id: "n", de: "A", a: en(3), pallets: 4 });
    expect(r.cabe).toBe(true);
    expect(r.excesoExtra).toBe(0);
    expect(r.cargaMax).toBeLessThanOrEqual(10);
  });
  it("descarga primero: llevando algo para B, no se recoge en B antes de dejarlo", () => {
    const r = mete(entrada([{ id: "1", de: "A", a: "B", pallets: 3 }]), { id: "n", de: "B", a: en(1) });
    expect(texto(r.paradas)).toBe("P1 D1 Pn Dn");
  });
  it("la orden que no cabe en ningún puesto vuelve con cabe:false y cuánto se pasa", () => {
    const r = mete(entrada([]), { id: "n", de: "A", a: en(3), pallets: 12 });
    expect(r.cabe).toBe(false);
    expect(r.excesoExtra).toBeGreaterThan(0);
  });
  it("dice a quién retrasa y cuánto", () => {
    const ruta = entrada([{ id: "1", de: "A", a: en(9), hasta: 535 }]);
    const r = mete(ruta, { id: "n", de: "A", a: en(9.2), hasta: 480 });
    expect(r.retrasos.some((x) => x.orden === "n" && x.despuesMin > 0)).toBe(true);
    expect(r.tardeExtraMin).toBe(r.retrasos.reduce((s, x) => s + x.despuesMin - x.antesMin, 0));
  });
  it("con lo ya hecho delante, nada entra antes", () => {
    const ruta = entrada([{ id: "1", de: "A", a: en(8) }, { id: "2", de: "A", a: en(9) }]);
    expect(texto(mete(ruta, { id: "n", de: "A", a: en(1) }, 2).paradas).startsWith("P1 D1")).toBe(true);
  });
  it("ya recogida: solo se coloca la entrega", () => {
    const r = mete(entrada([{ id: "1", de: "A", a: en(6) }]), { id: "n", de: "A", a: en(3), recogida: true });
    expect(r.filaRecogida).toBeNull();
    expect(r.paradas).toHaveLength(3);
  });
  it("sin punto de entrega, o ya en la ruta, lo dice; sin punto de recogida se coloca y avisa", () => {
    expect(insertaElPar({ ruta: entrada([]), nueva: entrada([{ id: "n", de: "A", a: null }]) })).toEqual({ ok: false, motivo: "sin_punto" });
    const ruta = entrada([{ id: "1", de: "A", a: en(3) }]);
    expect(insertaElPar({ ruta, nueva: ruta })).toEqual({ ok: false, motivo: "ya_esta" });
    const r = mete(ruta, { id: "n", de: "sin-pin", a: en(4) });
    expect(r.recogidaSinPunto).toBe(true);
    expect(r.filaEntrega).toBe(r.filaRecogida! + 1);
  });
  it("contra TODAS las parejas, medidas una a una: ninguna limpia es más de 3 millas más corta (60 rutas inventadas)", () => {
    let s = 7;
    const azar = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    const T = ["A", "B", "C"];
    for (let k = 0; k < 60; k++) {
      const orden = (id: string): O => { const de = T[Math.floor(azar() * 3)]; const a = T[Math.floor(azar() * 3)]; return { id, de, a: azar() < 0.4 && a !== de ? a : en(azar() * 10, azar() * 3), pallets: 1 + Math.floor(azar() * 5) }; };
      const ruta = entrada(Array.from({ length: 1 + Math.floor(azar() * 5) }, (_, i) => orden(String(i))));
      const o = orden("n"), r = mete(ruta, o);
      const filas = nueva(o).filas, todas = r.entrada, base = ruta.paradas;
      const antes = reglasDeLaEntrada(ruta), excesoAntes = mideLaLista(ruta).exceso;
      const P = r.paradas[r.filaRecogida!], D = r.paradas[r.filaEntrega];
      expect([P, D]).toEqual([filas.paradas[0], filas.paradas[1]]);
      let corta = Infinity;
      for (let i = 0; i <= base.length; i++) for (let j = i; j <= base.length; j++) {
        const e = entradaEnOrden(todas, [...base.slice(0, i), P, ...base.slice(i, j), D, ...base.slice(j)]);
        const m = mideLaLista(e);
        if (m.exceso <= excesoAntes && !violacionesNuevas(antes, reglasDeLaEntrada(e)).length) corta = Math.min(corta, m.centiMillas);
      }
      expect(r.cabe).toBe(corta < Infinity);
      if (r.cabe) expect(r.despues.centiMillas).toBeLessThanOrEqual(corta + 300);
    }
  });
});

describe("insertaVarias: una detrás de otra, sin depender de cómo se marcaron", () => {
  const xs = [{ id: "a", de: "B", a: en(8) }, { id: "b", de: "A", a: en(2) }, { id: "c", de: "B", a: en(7) }].map(nueva);
  it("el mismo resultado en cualquier orden de marcado, y las de la misma tienda en una visita", () => {
    const uno = insertaVarias({ ruta: entrada([]), nuevas: xs }), otro = insertaVarias({ ruta: entrada([]), nuevas: [...xs].reverse() });
    expect(texto(uno.entrada.paradas)).toBe(texto(otro.entrada.paradas));
    expect(texto(uno.entrada.paradas)).toMatch(/Pa Pc|Pc Pa/);
  });
  it("la que no tiene punto se dice una vez y las demás entran", () => {
    const r = insertaVarias({ ruta: entrada([]), nuevas: [...xs, nueva({ id: "z", de: "A", a: null })] });
    expect(r.sinColocar).toEqual([{ id: "z", motivo: "sin_punto" }]);
    expect(r.colocadas).toHaveLength(3);
  });
});

describe("costeConCadaChofer: el coste de todos, en el orden en que entran", () => {
  const lejos = entrada([{ id: "1", de: "C", a: en(9.5) }], undefined, { base: TIENDAS.C });
  const cerca = entrada([{ id: "2", de: "A", a: en(3) }]);
  const n = nueva({ id: "n", de: "A", a: en(2.9) });
  it("no reordena (D-395, D-421); los números y «de paso» dicen a quién le sale barata", () => {
    const r = costeConCadaChofer({ nuevas: [n], choferes: [{ clave: "Lejos", ruta: lejos }, { clave: "Cerca", ruta: cerca }] });
    expect(r.map((x) => x.clave)).toEqual(["Lejos", "Cerca"]);
    expect(r[1].dePaso).toBe(true);
    expect(r[0].millasExtra!).toBeGreaterThan(r[1].millasExtra!);
    expect(ordenaPorCoste(r).map((x) => x.clave)).toEqual(["Cerca", "Lejos"]);
    expect(texto(r[1].paradas!)).toBe(texto(insertaVarias({ ruta: cerca, nuevas: [n] }).entrada.paradas));
  });
  it("quien no puede dice por qué, en los dos idiomas", () => {
    const r = costeConCadaChofer({ nuevas: [nueva({ id: "n", de: "A", a: en(3), pallets: 11 })], choferes: [
      { clave: "Candado", ruta: cerca, bloqueada: true }, { clave: "Sin equipo", ruta: cerca, leFalta: ["liftgate"] }, { clave: "Chico", ruta: cerca },
    ] });
    expect(r.map((x) => [x.puede, x.motivo?.codigo])).toEqual([[false, "bloqueada"], [false, "falta_requisito"], [false, "sin_capacidad"]]);
    for (const x of r) { expect(x.motivo!.en).toBeTruthy(); expect(x.motivo!.es).not.toBe(x.motivo!.en); }
  });
  it("llegar tarde o pasarse del turno avisa, no impide", () => {
    const [r] = costeConCadaChofer({ nuevas: [nueva({ id: "n", de: "A", a: en(9), hasta: 490 })], choferes: [{ clave: "X", ruta: cerca, turnoHastaMin: 500 }] });
    expect(r.puede).toBe(true);
    expect(r.avisos.map((a) => a.codigo)).toEqual(["tarde", "pasa_del_turno"]);
  });
  it("el chofer que ya la lleva se mide sin ella y vuelta a meter", () => {
    const [r] = costeConCadaChofer({ nuevas: [nueva({ id: "2", de: "A", a: en(3) })], choferes: [{ clave: "X", ruta: cerca }] });
    expect(r.yaLaLleva).toBe(true);
    expect(r.millasExtra!).toBeCloseTo(mideLaLista(cerca).millas, 0);
    expect(sinLaOrden(cerca, "2").paradas).toHaveLength(0);
    expect(sinLaOrden(cerca, "otra")).toBe(cerca);
  });
});

describe("los dos pasos de un relevo en la misma ruta: b detrás de a (D-994)", () => {
  type Pt = { lat: number; lng: number };
  interface R { id: string; de: string; p: Pt; a: Pt; hasta?: number }
  const antesDe = new Map([["b", "a"]]);
  const filas = (l: R[]): EntradaDeOptimizar => {
    const f = l.flatMap((o) => [["P", o], ["D", o]] as ["P" | "D", R][]);
    return {
      paradas: f.map(([t, o]): ParadaDeLaLista => (t === "P" ? { tipo: "P", ordenes: [o.id], tienda: o.de } : { tipo: "D", orden: o.id })),
      puntos: f.map(([t, o]) => (t === "P" ? o.p : o.a)), cambios: f.map(([t]) => (t === "P" ? 2 : -2)), servicios: f.map(() => 10),
      ventanas: f.map(([t, o]) => (t === "D" && o.hasta ? { abre: 510, cierra: o.hasta, estrecha: true } : null)), base: en(0), capacidad: 10, salidaMin: 480,
    };
  };
  const una = (o: R): OrdenPorColocar => ({ id: o.id, filas: filas([o]) });
  const azar = (semilla: number) => { let s = semilla; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; };
  const caso = (rnd: () => number, otras: number) => {
    const pt = () => en(rnd() * 5, rnd() * 2.5), S2 = pt();
    return {
      a: { id: "a", de: "S1", p: pt(), a: S2 } as R, b: { id: "b", de: "S2", p: S2, a: pt(), ...(rnd() < 0.5 ? { hasta: 600 } : {}) } as R,
      otras: Array.from({ length: otras }, (_, i): R => ({ id: "r" + i, de: "T" + i, p: pt(), a: pt() })),
    };
  };
  const alReves = (l: readonly ParadaDeLaLista[]) => { const t = texto(l).split(" "); return t.indexOf("Pb") < t.indexOf("Da"); };

  it("500 rutas al azar por cada caso: 0 al revés, lo que estaba no se mueve, y lo prometido es lo medido", () => {
    const rnd = azar(9);
    let sinRegla = 0;
    for (let k = 0; k < 500; k++) {
      const { a, b, otras } = caso(rnd, k % 4);
      const casos: [R[], R[]][] = [[otras, [a, b]], [otras, [b, a]], [[a, ...otras], [b]], [[...otras, b], [a]]];
      for (const [estan, llegan] of casos) {
        const ruta = filas(estan), v = insertaVarias({ ruta, nuevas: llegan.map(una), antesDe });
        expect(v.sinColocar).toEqual([]);
        expect(alReves(v.entrada.paradas), texto(v.entrada.paradas)).toBe(false);
        expect(texto(v.entrada.paradas.filter((p) => ruta.paradas.includes(p)))).toBe(texto(ruta.paradas));
        const ultima = v.colocadas[v.colocadas.length - 1].r;
        expect(ultima.despues).toEqual(mideLaLista(v.entrada));
        const c = costeConCadaChofer({ nuevas: llegan.map(una), choferes: [{ clave: "x", ruta }], antesDe })[0];
        expect(texto(c.paradas!)).toBe(texto(v.entrada.paradas));
        expect(c.millasExtra).toBeCloseTo((mideLaLista(v.entrada).centiMillas - mideLaLista(ruta).centiMillas) / 100, 5);
        if (alReves(insertaVarias({ ruta, nuevas: llegan.map(una) }).entrada.paradas)) sinRegla++;
      }
      expect(texto(insertaVarias({ ruta: filas(otras), nuevas: [una(a), una(b)], antesDe }).entrada.paradas)).toBe(texto(insertaVarias({ ruta: filas(otras), nuevas: [una(b), una(a)], antesDe }).entrada.paradas));
    }
    expect(sinRegla).toBeGreaterThan(100); // sin decirle los pares, SÍ las ponía al revés
  }, 120_000);
  it("b ya está y llega a (o llega b, o una tercera): el puesto elegido es el que MENOS retraso deja en la banda de 3 millas, con la espera de verdad", () => {
    const rnd = azar(77), pt = () => en(rnd() * 5, rnd() * 3), tarde = (m: { tarde: readonly { minutos: number }[] }) => m.tarde.reduce((s, t) => s + t.minutos, 0);
    let conBanda = 0, sinEspera = 0;
    for (let k = 0; k < 450; k++) {
      const S2 = pt(), a: R = { id: "a", de: "S1", p: pt(), a: S2 }, b: R = { id: "b", de: "S2", p: S2, a: pt(), hasta: 600 + Math.floor(rnd() * 120) };
      const otras = Array.from({ length: 1 + (k % 3) }, (_, i): R => ({ id: "r" + i, de: "T" + i, p: pt(), a: pt(), hasta: 560 + Math.floor(rnd() * 200) }));
      const x: R = { id: "x", de: "T0", p: pt(), a: pt(), hasta: 640 };
      const [estan, llega] = k % 3 === 0 ? [[...otras, b], a] : k % 3 === 1 ? [[a, ...otras], b] : [[a, ...otras, b], x];
      const ruta = filas(estan), r = insertaElPar({ ruta, nueva: una(llega).filas, antesDe });
      if (!r.ok) throw new Error(r.motivo);
      const deAntes = reglasDeLaEntrada(conLasEsperas(ruta, antesDe)), [P, D] = una(llega).filas.paradas, limpios: { lista: string; m: ReturnType<typeof mideLaLista> }[] = [];
      const de = new Map([...estan, llega].map((o) => [o.id, o])), base = ruta.paradas;
      for (let i = 0; i <= base.length; i++) for (let j = i; j <= base.length; j++) {
        const lista = [...base.slice(0, i), P, ...base.slice(i, j), D, ...base.slice(j)];
        if (alReves(lista)) continue;
        const junta = filas([...de.values()]), donde = new Map(junta.paradas.map((p) => [texto([p]), p]));
        const e = conLasEsperas(entradaEnOrden(junta, lista.map((p) => donde.get(texto([p]))!)), antesDe);
        if (!violacionesNuevas(deAntes, reglasDeLaEntrada(e)).length && mideLaLista(e).exceso === 0) limpios.push({ lista: texto(lista), m: mideLaLista(e) });
      }
      expect(r.cabe).toBe(limpios.length > 0);
      if (!r.cabe) continue;
      const tope = Math.min(...limpios.map((c) => c.m.centiMillas)) + 300, banda = limpios.filter((c) => c.m.centiMillas <= tope);
      expect(tarde(r.despues), "caso " + k).toBe(Math.min(...banda.map((c) => tarde(c.m))));
      expect(r.despues).toEqual(limpios.find((c) => c.lista === texto(r.paradas))!.m);
      if (banda.length > 1) conBanda++;
      if (new Set(banda.map((c) => tarde(c.m))).size > 1) sinEspera++;
    }
    expect(conBanda).toBeGreaterThan(100);
    expect(sinEspera).toBeGreaterThan(50); // había donde equivocarse
  }, 120_000);
  it("b espera a que LLEGUE a más una hora, sin contar su descarga; y una hora de otra ruta sigue valiendo", () => {
    const a: R = { id: "a", de: "S1", p: en(0), a: en(4) }, b: R = { id: "b", de: "S2", p: en(4), a: en(6) };
    const ruta = filas([a]), llega = 480 + mideLaLista({ ...ruta, fin: null }).minutos - 10;
    const r = insertaElPar({ ruta, nueva: una(b).filas, antesDe });
    expect(r.ok && r.entrada.recogidaDesde).toEqual([null, null, llega + 60, null]);
    expect(r.ok && r.despues.esperaMin).toBe(50); // descarga 10 de esos 60
    const sola = una(b).filas, conHora = { ...sola, recogidaDesde: [900, null] };
    expect(insertaElPar({ ruta: filas([]), nueva: conHora, antesDe })).toEqual(insertaElPar({ ruta: filas([]), nueva: conHora }));
  });
  it("sin relevos en la ruta, pasar los pares no cambia nada", () => {
    const rnd = azar(5);
    for (let k = 0; k < 60; k++) {
      const { b, otras } = caso(rnd, 1 + (k % 4)), ruta = filas(otras);
      expect(conLasEsperas(ruta, antesDe)).toBe(ruta);
      expect(insertaElPar({ ruta, nueva: una(b).filas, antesDe })).toEqual(insertaElPar({ ruta, nueva: una(b).filas }));
    }
  });
  it("sin ningún puesto posible, o si su paso a no entra, lo dice", () => {
    const { a, b } = caso(azar(2), 0);
    expect(insertaElPar({ ruta: filas([b]), nueva: una(a).filas, filasFijas: 2, antesDe })).toEqual({ ok: false, motivo: "relevo" });
    const sinPin = { id: "a", filas: { ...una(a).filas, puntos: [a.p, null] } };
    expect(insertaVarias({ ruta: filas([]), nuevas: [una(b), sinPin], antesDe }).sinColocar).toEqual([{ id: "a", motivo: "sin_punto" }, { id: "b", motivo: "relevo" }]);
    expect(costeConCadaChofer({ nuevas: [una(a)], choferes: [{ clave: "x", ruta: filas([b]), filasFijas: 2 }], antesDe })[0].motivo?.codigo).toBe("relevo");
  });
  it("tres pasos, marcados al revés: a, b, c", () => {
    const { a, b } = caso(azar(7), 0), c: R = { id: "c", de: "S3", p: b.a, a: en(1) };
    expect(texto(insertaVarias({ ruta: filas([]), nuevas: [una(c), una(b), una(a)], antesDe: new Map([["b", "a"], ["c", "b"]]) }).entrada.paradas)).toBe("Pa Da Pb Db Pc Dc");
  });
});

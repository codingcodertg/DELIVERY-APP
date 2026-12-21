import { describe, expect, it } from "vitest";
import type { Delivery } from "./types";
import type { InformeDelDia } from "./reportes-choferes/dia";
import { carrilesPara, cifrasDelDerby, consejoDelDerby, fechasDelRango, posicionEnLaPista, ZONAS_DEL_DERBY, type CifraDelDerby, type EntradaDelDerby } from "./derby-de-choferes";
import { derbyDeDemo } from "./derby-demo";
import { kpisDeChoferes } from "./kpi-de-choferes";
import { gpsDeLosInformes, usoDeLaApp } from "./uso-de-la-app";
import { marcasPorOrden } from "./marca-contra-gps";
import { tiemposGpsPorDia } from "./eficiencia-gps";
import { idDelChofer } from "./marcado-por";
import { desgloseDelChofer } from "./puntaje-de-choferes";
import { puntajeDeScoring, PUNTAJE_MAXIMO } from "./metas-de-choferes";

const DIA = "2026-12-10";
const at = (h: number, m = 0) => `${DIA}T${String(h + 6).padStart(2, "0")}:${String(m).padStart(2, "0")}:00.000Z`;   // hora de Texas (CST)
const orden = (id: string, chofer: string, extra: Partial<Delivery> = {}) => ({
  id, order_no: id, assigned_driver: chofer, delivery_date: DIA, input_date: DIA, created_at: at(6), stage: "delivered", is_training: false, order_type: "Customer",
  route_duration: "30 min", actual_pallets: 2, pickup_gps_at: at(8, 5), pod_delivered_at: at(9, 30), ...extra,
}) as unknown as Delivery;
const ev = (id: string, orden_: string, kind: string, quien: string, cuando: string) => ({ id, delivery_id: orden_, kind, created_by: quien, created_at: cuando }) as never;
/** Un día de rastro de camión: sale de la recogida 8:05 y acaba la entrega a `fin`. */
const informe = (chofer: string, id: string, fin: string) => ({
  chofer, fecha: DIA, rastro: { fuente: "camion", escaso: false, hasta: Date.parse(at(20)) }, visitas: [], real: { primeraSalida: Date.parse(at(8, 5)) },
  paradas: [
    { clave: id + "P", ordenId: id, tipo: "P", lugar: "x", fuente: "camion", llegada: Date.parse(at(7, 50)), salida: Date.parse(at(8, 5)), motivo: null, visita: null, toque: { t: Date.parse(at(8, 5)), metros: 20, enLaParada: true } },
    { clave: id + "D", ordenId: id, tipo: "D", lugar: "y", fuente: "camion", llegada: Date.parse(at(9)), salida: Date.parse(fin), motivo: null, visita: null, toque: { t: Date.parse(at(9, 30)), metros: 30, enLaParada: true } },
  ],
}) as unknown as InformeDelDia;

const personas = [{ id: "a", full_name: "Ana Uno" }, { id: "b", full_name: "Beto Dos" }, { id: "c", full_name: "Caro Tres" }, { id: "x", full_name: "Se Fue" }] as never[];
const entrada = (extra: Partial<EntradaDelDerby> = {}): EntradaDelDerby => ({
  choferes: [{ id: "a", full_name: "Ana Uno" }, { id: "b", full_name: "Beto Dos" }, { id: "c", full_name: "Caro Tres" }], personas,
  ordenes: [orden("1", "Ana Uno"), orden("2", "Ana Uno"), orden("3", "Beto Dos"), orden("4", "Se Fue")],
  turnos: [], ausencias: [], desde: "2026-12-01", hasta: "2026-12-21",
  eventos: [
    ev("e1", "1", "picked_up", "a", at(8, 5)), ev("e2", "1", "delivered", "a", at(9, 30)), ev("e3", "2", "delivered", "oficina", at(12)),
    ev("e4", "3", "picked_up", "b", at(8, 5)), ev("e5", "3", "delivered", "b", at(9, 30)), ev("e6", "4", "delivered", "x", at(9, 30)),
  ],
  informes: [informe("Ana Uno", "1", at(11)), informe("Beto Dos", "3", at(9, 32))],
  ...extra,
});

/** Lo que hace /driver-kpis, paso a paso (`driver-kpis/page.tsx`), para comparar. */
function comoLaPantalla(e: EntradaDelDerby) {
  const filas = kpisDeChoferes({ ordenes: e.ordenes, turnos: e.turnos, incidentes: [], nombrePorId: () => undefined, idDe: (n) => idDelChofer(n, e.personas), desde: e.desde, hasta: e.hasta, gps: tiemposGpsPorDia(e.informes) });
  const uso = usoDeLaApp({ ordenes: e.ordenes, eventos: e.eventos, personas: e.personas, desde: e.desde, hasta: e.hasta, gps: gpsDeLosInformes(e.informes, marcasPorOrden(e.informes)) });
  return new Map(filas.map((k) => [k.chofer, desgloseDelChofer(k, uso.get(k.chofer))]));
}

describe("el número del Derby es el de /driver-kpis", () => {
  it("mismo puntaje y mismas tres cifras que desgloseDelChofer, con Efficiency de verdad", () => {
    const e = entrada(), pantalla = comoLaPantalla(e), cifras = cifrasDelDerby(e);
    for (const c of cifras.slice(0, 2)) {
      const d = pantalla.get(c.nombre)!;
      expect([c.puntaje, c.usoPct, c.precisionPct, c.eficienciaPct]).toEqual([d.puntaje, d.usoPct, d.precisionPct, d.eficienciaPct]);
    }
    // Control: el caso distingue. Ana, 1 de 2 marcadas y una ruta más lenta de lo esperado; Beto, todo bien.
    const [ana, beto] = cifras;
    expect(ana.usoPct).toBe(50);
    expect(ana.eficienciaPct).toBeGreaterThan(0);
    expect(ana.eficienciaPct).toBeLessThan(100);
    expect(beto.usoPct).toBe(100);
    expect(beto.puntaje).toBeGreaterThan(ana.puntaje!);
  });

  it("un día libre aprobado no cuenta en su contra (la orden que marcó otro sale de la cuenta)", () => {
    const libre = [{ employee_id: "a", type: "vacation", status: "approved", start_date: DIA, end_date: DIA }];
    expect(cifrasDelDerby(entrada({ ausencias: libre }))[0].usoPct).toBe(100);
    expect(cifrasDelDerby(entrada({ ausencias: [{ ...libre[0], status: "pending" }] }))[0].usoPct).toBe(50);
  });

  it("solo los choferes activos que se le pasan; quien no tiene órdenes sale sin puntaje y sin nivel", () => {
    const cifras = cifrasDelDerby(entrada());
    expect(cifras.map((c) => c.nombre)).toEqual(["Ana Uno", "Beto Dos", "Caro Tres"]);
    const caro = carrilesPara(cifras, { id: "z", veTodos: true }).at(-1)!;
    expect(caro).toMatchObject({ nombre: "Caro Tres", puntaje: null, nivel: null, puesto: null });
  });
});

const cifra = (id: string, puntaje: number | null): CifraDelDerby => ({ id, nombre: id.toUpperCase(), puntaje, usoPct: 80, precisionPct: 70, eficienciaPct: 90 });

describe("el puesto y lo que ve cada quien", () => {
  it("empate: comparten puesto y el siguiente salta; sin puntaje, al final y sin puesto", () => {
    const r = carrilesPara([cifra("d", null), cifra("c", 100), cifra("b", 150), cifra("a", 150), cifra("e", 0)], { id: "", veTodos: false });
    expect(r.map((c) => [c.nombre, c.puesto])).toEqual([["A", 1], ["B", 1], ["C", 3], ["E", 4], ["D", null]]);
    expect(r.find((c) => c.nombre === "E")!.nivel).toBe(0);
  });

  it("el chofer recibe solo su detalle; admin y logística, todos; y ninguna clave de más", () => {
    const cs = [cifra("a", 150), cifra("b", 90)];
    const chofer = carrilesPara(cs, { id: "b", veTodos: false });
    expect(chofer.map((c) => [c.propio, c.detalle])).toEqual([[false, null], [true, { usoPct: 80, precisionPct: 70, eficienciaPct: 90 }]]);
    expect(carrilesPara(cs, { id: "z", veTodos: true }).every((c) => c.detalle && !c.propio)).toBe(true);
    for (const c of chofer) expect(Object.keys(c).sort()).toEqual(["detalle", "nivel", "nombre", "propio", "puesto", "puntaje"]);
  });
});

describe("rango, pista y consejo", () => {
  it("mes, semana (domingo) y mes pasado, también en enero", () => {
    expect(fechasDelRango("mes", "2026-12-21")).toEqual({ desde: "2026-12-01", hasta: "2026-12-21" });
    expect(fechasDelRango("semana", "2026-12-23")).toEqual({ desde: "2026-12-20", hasta: "2026-12-23" });
    expect(fechasDelRango("semana", "2026-12-20")).toEqual({ desde: "2026-12-20", hasta: "2026-12-20" });
    expect(fechasDelRango("mesPasado", "2027-01-05")).toEqual({ desde: "2026-12-01", hasta: "2026-12-31" });
  });

  it("las zonas cubren la pista entera, sin huecos, y el puntaje cae a escala", () => {
    expect(ZONAS_DEL_DERBY.map((z) => z.desde)).toEqual([0, 30, 60, 120, 180]);
    expect(ZONAS_DEL_DERBY.reduce((s, z) => s + z.ancho, 0)).toBeCloseTo(100);
    expect(posicionEnLaPista(60)).toBe(30);
    expect(posicionEnLaPista(PUNTAJE_MAXIMO)).toBe(100);
  });

  it("dice la cifra que más sube el puntaje, con la fórmula de la app", () => {
    const d = { usoPct: 90, precisionPct: 40, eficienciaPct: 95 };
    expect(consejoDelDerby(d)).toEqual({ tipo: "palanca", palanca: "precision", puntaje: puntajeDeScoring(90, 100, 0.95) });
    expect(consejoDelDerby({ usoPct: 90, precisionPct: 90, eficienciaPct: 40 })).toMatchObject({ palanca: "eficiencia", puntaje: 180 });
    expect(consejoDelDerby({ usoPct: 100, precisionPct: 100, eficienciaPct: null })).toEqual({ tipo: "maximo" });
    expect(consejoDelDerby({ usoPct: 0, precisionPct: null, eficienciaPct: null })).toEqual({ tipo: "sin_datos" });
  });

  it("el demo aguanta de 1 a 8 carriles", () => {
    for (let n = 1; n <= 8; n++) expect(derbyDeDemo(n, "mes", "2026-12-21", { id: "u-drv", veTodos: false }).carriles).toHaveLength(n);
  });
});

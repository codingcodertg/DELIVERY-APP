import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { avisoDelHueco, costeDeLaRuta, escrituraDelHueco, mejorLugar, MILLAS_DE_MAS_POR_LA_VENTANA, millasEstimadas, type ParadaDeRuta } from "./mejor-lugar";
import { splitIntoTrips } from "./dispatch";
import { cambiosDeLaLista, cargaAntesDeLaEntrega, listaConEntregasEn, listaDelChofer } from "./lista-unica";
import { FACTOR_DE_RODEO, millasEnLineaRecta } from "./route-times/proveedores";
import type { Delivery } from "./types";

/** «📍 Mejor lugar» del Gestor de Rutas (D-411): una orden entra sola en el hueco más barato, sin reoptimizar el resto. */

const BASE = { lat: 29.7, lng: -95.4 };
const p = (id: string, lat: number, lng: number, ventana: [number, number] | null = null, pallets = 2): ParadaDeRuta & { lat: number; lng: number } =>
  ({ id, lat, lng, pallets, ventana, servicioMin: 15 });
// Una fila recta hacia el este desde la base: A, B, C.
const A = p("A", 29.7, -95.3), B = p("B", 29.7, -95.2), C = p("C", 29.7, -95.1);

afterEach(() => { vi.unstubAllGlobals(); });

describe("dónde entra", () => {
  it("entra entre sus vecinos: una orden entre A y B va en la parada 2 del viaje 1, casi sin millas de más", () => {
    const r = mejorLugar({ viajes: [[A, B, C]], nueva: p("X", 29.7, -95.25), base: BASE, capacidad: 12, inicioMin: 480 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.hueco).toMatchObject({ viaje: 0, puesto: 1, nuevoViaje: false });
    expect(r.hueco.millasExtra).toBeLessThan(0.05);
    expect(r.huecosMirados).toBe(4);
    // El siguiente mejor cuesta más: es lo que dice el aviso para explicar el porqué.
    expect(r.siguiente!.millasExtra).toBeGreaterThan(r.hueco.millasExtra);
  });

  it("respeta la capacidad: con el viaje 1 lleno va al viaje 2, aunque el 1 le quede más cerca", () => {
    const lleno = [p("A", 29.7, -95.3, null, 12)];
    const r = mejorLugar({ viajes: [lleno, [C]], nueva: p("X", 29.7, -95.29), base: BASE, capacidad: 12, inicioMin: 480 });
    expect(r.ok && r.hueco.viaje).toBe(1);
    expect(r.ok && r.hueco.nuevoViaje).toBe(false);
  });

  it("si no cabe en ningún viaje, va en uno nuevo al final", () => {
    const r = mejorLugar({ viajes: [[p("A", 29.7, -95.3, null, 11)], [p("C", 29.7, -95.1, null, 11)]], nueva: p("X", 29.7, -95.25, null, 3), base: BASE, capacidad: 12, inicioMin: 480 });
    expect(r.ok && r.hueco).toMatchObject({ viaje: 2, puesto: 0, nuevoViaje: true });
    expect(r.ok && r.huecosMirados).toBe(1);
  });

  it("nunca abre un viaje nuevo si cabe en uno que ya existe", () => {
    const r = mejorLugar({ viajes: [[p("C", 29.7, -95.1, null, 2)]], nueva: p("X", 29.9, -95.9, null, 2), base: BASE, capacidad: 12, inicioMin: 480 });
    expect(r.ok && r.hueco.nuevoViaje).toBe(false);
    expect(r.ok && r.huecosMirados).toBe(2);
  });

  it("las ventanas, si no cuestan un rodeo (D-1029): entre huecos que miden casi lo mismo, el que no retrasa a nadie", () => {
    const Bv = p("B", 29.7, -95.1, [480, 530]);
    const Cn = p("C", 29.9, -95.35);
    // X, al lado de B: delante o detrás de B son casi las mismas millas, pero delante hace llegar tarde a B.
    const X = p("X", 29.701, -95.11);
    const sinVentana = mejorLugar({ viajes: [[{ ...Bv, ventana: null }, Cn]], nueva: X, base: BASE, capacidad: 12, inicioMin: 480 });
    const conVentana = mejorLugar({ viajes: [[Bv, Cn]], nueva: X, base: BASE, capacidad: 12, inicioMin: 480 });
    // Por millas, delante de B…
    expect(sinVentana.ok && sinVentana.hueco.puesto).toBe(0);
    // …pero eso haría llegar tarde a B: con la ventana, va detrás, sin retrasos nuevos y sin rodeo.
    expect(conVentana.ok && conVentana.hueco.puesto).toBe(1);
    expect(conVentana.ok && conVentana.hueco.tardeExtraMin).toBe(0);
    // Y el porqué: el más corto era el de delante de B, y retrasaba.
    expect(conVentana.ok && conVentana.masCorto).toMatchObject({ viaje: 0, puesto: 0 });
    expect(conVentana.ok && conVentana.masCorto!.tardeExtraMin).toBeGreaterThan(0);
    expect(conVentana.ok && conVentana.hueco.millasExtra - conVentana.masCorto!.millasExtra).toBeLessThanOrEqual(MILLAS_DE_MAS_POR_LA_VENTANA);
    expect(sinVentana.ok && sinVentana.masCorto).toBeNull();
  });

  it("D-1029 · «agrega más millas»: por no llegar tarde a una ventana no se da un rodeo — gana el hueco corto", () => {
    // El caso de la prueba de D-411, que elegía el final de la ruta (sin retrasos) aunque costara muchas más millas.
    const Bv = p("B", 29.7, -95.1, [480, 530]);
    const Cn = p("C", 29.9, -95.35);
    const X = p("X", 29.705, -95.35);
    const r = mejorLugar({ viajes: [[Bv, Cn]], nueva: X, base: BASE, capacidad: 12, inicioMin: 480 });
    if (!r.ok) throw new Error("sin hueco");
    const antes = costeDeLaRuta([[Bv, Cn]], BASE, 480).millas;
    const alFinal = costeDeLaRuta([[Bv, Cn, X]], BASE, 480);
    const delante = costeDeLaRuta([[X, Bv, Cn]], BASE, 480);
    // El puntual (al final) cuesta más que la banda sobre el corto (delante de B, que llega tarde a B).
    expect(alFinal.tardeMin).toBe(0);
    expect(delante.tardeMin).toBeGreaterThan(0);
    expect(alFinal.millas - delante.millas).toBeGreaterThan(MILLAS_DE_MAS_POR_LA_VENTANA);
    // Gana el corto, y lo dice: llega tarde.
    expect(r.hueco).toMatchObject({ viaje: 0, puesto: 0 });
    expect(r.hueco.millasExtra).toBeCloseTo(delante.millas - antes, 6);
    expect(r.hueco.tardeExtraMin).toBeGreaterThan(0);
    expect(r.masCorto).toBeNull();
    // Ningún hueco elegido añade más millas que el más corto + la banda, sea cual sea la ventana.
    expect(r.hueco.millasExtra).toBeLessThanOrEqual(delante.millas - antes + MILLAS_DE_MAS_POR_LA_VENTANA);
  });

  it("una orden sin pin no se coloca: lo dice", () => {
    expect(mejorLugar({ viajes: [[A]], nueva: p("X", NaN, NaN), base: BASE, capacidad: 12, inicioMin: 480 })).toEqual({ ok: false, motivo: "sin_punto" });
  });

  it("sin base, la ruta es abierta y aun así elige", () => {
    const r = mejorLugar({ viajes: [[A, B, C]], nueva: p("X", 29.7, -95.15), base: null, capacidad: 12, inicioMin: 480 });
    expect(r.ok && r.hueco.puesto).toBe(2);
  });

  it("el coste es la estimación en línea recta con su rodeo, y no llama a nadie (ni Google ni OSRM)", () => {
    const llamadas = vi.fn(() => { throw new Error("no debería llamar"); });
    vi.stubGlobal("fetch", llamadas);
    expect(millasEstimadas(A, B)).toBeCloseTo(millasEnLineaRecta(A, B) * FACTOR_DE_RODEO, 6);
    mejorLugar({ viajes: [[A, B, C]], nueva: p("X", 29.7, -95.25), base: BASE, capacidad: 12, inicioMin: 480 });
    expect(llamadas).not.toHaveBeenCalled();
  });
});

describe("el reloj y las millas de la ruta", () => {
  const d = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => millasEstimadas(a, b);
  const min = (millas: number) => (millas / 30) * 60;
  it("un viaje es un lazo: sale de la base y vuelve", () => {
    expect(costeDeLaRuta([[A]], BASE, 480).millas).toBeCloseTo(2 * d(BASE, A), 6);
  });
  it("la llegada a la segunda parada suma el manejo y la descarga de la primera", () => {
    const r = costeDeLaRuta([[A, B]], BASE, 480);
    expect(r.llegadas.get("A")).toBeCloseTo(480 + min(d(BASE, A)), 6);
    expect(r.llegadas.get("B")).toBeCloseTo(480 + min(d(BASE, A)) + 15 + min(d(A, B)), 6);
  });
  it("llegar antes de que abra la ventana espera a que abra", () => {
    expect(costeDeLaRuta([[{ ...A, ventana: [600, 660] }]], BASE, 480).llegadas.get("A")).toBe(600);
  });
  it("entre un viaje y el siguiente, la vuelta a la base y la recarga", () => {
    const r = costeDeLaRuta([[A], [B]], BASE, 480);
    expect(r.llegadas.get("B")).toBeCloseTo(480 + 2 * min(d(BASE, A)) + 15 + 20 + min(d(BASE, B)), 6);
  });
});

describe("qué se escribe", () => {
  const viajes = [[{ id: "A" }, { id: "B" }], [{ id: "C" }]];
  it("en una ruta que parte la capacidad sola: solo la secuencia, sin tocar los viajes", () => {
    expect(escrituraDelHueco(viajes, "X", { viaje: 0, puesto: 1 }, false)).toEqual({ ids: ["A", "X", "B", "C"], loadNoDeLaNueva: null });
  });
  it("con viajes puestos a mano: también el viaje de cada parada, y la nueva en el suyo", () => {
    expect(escrituraDelHueco(viajes, "X", { viaje: 1, puesto: 0 }, true)).toEqual({
      ids: ["A", "B", "X", "C"], loadNoById: { A: null, B: null, X: 2, C: 2 }, loadNoDeLaNueva: 2,
    });
  });
  it("un viaje nuevo va al final", () => {
    expect(escrituraDelHueco(viajes, "X", { viaje: 2, puesto: 0 }, true).loadNoById).toEqual({ A: null, B: null, C: 2, X: 3 });
  });

  it("en una ruta que parte la capacidad sola, lo escrito se vuelve a partir IGUAL (la pantalla no mueve ningún corte)", () => {
    const d = (id: string, pallets: number) => ({ id, est_pallets: pallets, actual_pallets: null }) as unknown as Delivery;
    const paradas = [d("A", 5), d("B", 5), d("C", 4), d("D", 6)];
    const antes = splitIntoTrips(paradas, 12);
    expect(antes.map((v) => v.map((x) => x.id))).toEqual([["A", "B"], ["C", "D"]]);
    const aPar = (x: Delivery, i: number) => p(x.id, 29.7, -95.3 + i * 0.05, null, x.est_pallets ?? 0);
    const r = mejorLugar({ viajes: antes.map((v) => v.map((x) => aPar(x, paradas.indexOf(x)))), nueva: p("X", 29.7, -95.19, null, 2), base: BASE, capacidad: 12, inicioMin: 480 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const w = escrituraDelHueco(antes, "X", r.hueco, false);
    const despues = splitIntoTrips(w.ids.map((id) => (id === "X" ? d("X", 2) : paradas.find((x) => x.id === id)!)), 12);
    const esperado = antes.map((v) => v.map((x) => x.id));
    esperado[r.hueco.viaje].splice(r.hueco.puesto, 0, "X");
    expect(despues.map((v) => v.map((x) => x.id))).toEqual(esperado);
  });

  it("D-443: la recogida va antes que la entrega: en la lista, la P de la nueva sale justo delante de su D", () => {
    const ordenes = ["A", "B", "C"].map((id, i) => ({ id, store: "Tienda", est_pallets: 1, route_seq: i }));
    const lista = listaDelChofer(ordenes, 12);
    const nueva = listaConEntregasEn(lista, ["A", "B", "X", "C"], [...ordenes, { id: "X", store: "Otra tienda" }]);
    const iP = nueva.findIndex((s) => s.tipo === "P" && s.ordenes.includes("X"));
    const iD = nueva.findIndex((s) => s.tipo === "D" && s.orden === "X");
    expect(iP).toBeGreaterThanOrEqual(0);
    expect(iD).toBe(iP + 1);
  });
  it("D-443: `admite` de la pantalla — la carga a bordo en el puesto más la nueva, contra la capacidad", () => {
    // 6 + 5 a bordo tras recogerlas; se entregan 6 y 5. Una de 2: en el puesto 0 irían 11 + 2 = 13 > 12; tras entregar A, 5 + 2.
    const ordenes = [{ id: "A", store: "T", est_pallets: 6, route_seq: 0 }, { id: "B", store: "T", est_pallets: 5, route_seq: 1 }];
    const lista = listaDelChofer(ordenes, 12);
    const cambios = cambiosDeLaLista(lista, ordenes);
    expect(cargaAntesDeLaEntrega(lista, cambios, 0)).toBe(11);
    expect(cargaAntesDeLaEntrega(lista, cambios, 1)).toBe(5);
    expect(cargaAntesDeLaEntrega(lista, cambios, 2)).toBe(0);
  });
});

describe("el aviso dice dónde y por qué", () => {
  it("viaje, parada, entre quién, millas, hora y el siguiente mejor", () => {
    const a = avisoDelHueco({
      orden: "1003", ruta: "Diego Driver",
      hueco: { viaje: 0, puesto: 1, nuevoViaje: false, millasExtra: 0.04, tardeExtraMin: 0, llegadaMin: 505 },
      totalDelViaje: 4, anterior: "1001", siguienteParada: "1002", huecosMirados: 4,
      alternativa: { viaje: 0, puesto: 3, nuevoViaje: false, millasExtra: 2.2, tardeExtraMin: 0, llegadaMin: 600 },
    });
    // D-443: sin viajes, el aviso dice solo la parada (antes: «viaje 1, parada 2 de 4»).
    expect(a.es).toBe("#1003 → Diego Driver, parada 2 de 4 (entre #1001 y #1002): +0.0 mi, ~08:25, sin retrasos nuevos. El mejor de 4 hueco(s), estimación en línea recta. El siguiente mejor: parada 4, +2.2 mi.");
    expect(a.en).toContain("Diego Driver, stop 2 of 4 (between #1001 and #1002)");
  });
  it("si el más corto retrasaba una ventana, lo dice: es el porqué", () => {
    const a = avisoDelHueco({
      orden: "1064", ruta: "FT3", hueco: { viaje: 0, puesto: 1, nuevoViaje: false, millasExtra: 1.8, tardeExtraMin: 0, llegadaMin: 554 },
      totalDelViaje: 3, anterior: "1010", siguienteParada: "1032", huecosMirados: 5, alternativa: null,
      masCorto: { viaje: 0, puesto: 2, nuevoViaje: false, millasExtra: 1.62, tardeExtraMin: 80, llegadaMin: 700 },
    });
    expect(a.es).toContain("El más corto (parada 3, +1.6 mi) sumaba 80 min de retraso en las ventanas.");
  });
  it("un viaje nuevo lo dice, y el retraso también", () => {
    const a = avisoDelHueco({
      orden: "9", ruta: "R", hueco: { viaje: 2, puesto: 0, nuevoViaje: true, millasExtra: 10, tardeExtraMin: 7, llegadaMin: 700 },
      totalDelViaje: 1, anterior: null, siguienteParada: null, huecosMirados: 1, alternativa: null,
    });
    expect(a.es).toContain("viaje nuevo 3 (no cabía en ninguno)");
    expect(a.es).toContain("+7 min tarde");
    expect(a.es).toContain("(sola)");
  });
});

describe("la pantalla del Gestor usa «Mejor lugar»", () => {
  const pagina = readFileSync(join(process.cwd(), "src/app/(app)/routes/page.tsx"), "utf8").split("\r\n").join("\n").replace(/\s+/g, " ");
  const cuerpo = (() => {
    const i = pagina.indexOf("const colocaEnElMejorLugar = async");
    const fin = pagina.indexOf("// ---- Deshacer / rehacer (D-417)", i);
    expect(fin).toBeGreaterThan(i);
    return pagina.slice(i, fin);
  })();

  it("el botón del recuadro «Elige conductor» coloca en la ruta del elegido, y se apaga sin elegido o con la ruta bloqueada", () => {
    expect(pagina).toContain("data-mejor-lugar disabled={!conductorElegido || asignando || (!!conductorElegido && bloqueada(conductorElegido))}");
    expect(pagina).toContain("onClick={() => { if (conductorElegido) void colocaEnElMejorLugar(conductorElegido); }}");
  });
  it("con la ruta bloqueada, el recuadro dice por qué", () => {
    expect(pagina).toContain("{conductorElegido && bloqueada(conductorElegido) && ( <span className=\"hint\" data-mejor-lugar-bloqueada");
  });
  it("mira el candado ANTES de tocar nada, y avisa", () => {
    expect(cuerpo.indexOf("if (bloqueada(laneKey)) {")).toBeGreaterThan(-1);
    expect(cuerpo.indexOf("if (bloqueada(laneKey)) {")).toBeLessThan(cuerpo.indexOf("updateDelivery("));
    expect(cuerpo).toContain("Mejor lugar no la toca");
  });
  it("el hueco sale de `mejorLugar` sobre la LISTA que pinta la pantalla (D-443: sus entregas, un solo viaje), con lo que cabe en cada puesto y las ventanas", () => {
    expect(cuerpo).toContain("let lista: ParadaDeLaLista[] = lecturaDe(laneKey, paradas).paradas;");
    expect(cuerpo).toContain("const cabe = admiteEnLaLista(lista, paradas, capacidad);");
    // **Puesto al día por la base del día (166, 2026-10-11)**: también le pasa dónde termina la ruta ese día (`finParaEstimar`).
    expect(cuerpo).toContain("mejorLugar({ viajes: [entregas.map(aParada)], nueva: aParada(d), base, fin: finParaEstimar(laneKey), capacidad, inicioMin: inicioDe(laneKey), admite: (_v, puesto) => cabe(puesto, palletsDeLaOrden(d)) })");
    expect(cuerpo).toContain("const capacidad = capacityFor(driverOf(laneKey));");
    expect(cuerpo).toContain("ventana: parseWindow(x.delivery_windows), servicioMin: descargaDeLaOrdenMin(x, serviceMin)");
  });
  it("escribe la lista con la nueva dentro: la nueva con su chofer, su puesto y su recogida, y la lista entera con `reorderStops`", () => {
    expect(cuerpo).toContain("const nueva = listaConEntregasEn(lista, ids, [...paradas, d]);");
    expect(cuerpo).toContain("const e = escrituraDeLaLista(nueva, desde);");
    expect(cuerpo).toContain("await updateDelivery(d.id, { assigned_driver: laneKey, route_seq: puestoEn(desde, e.ids.indexOf(d.id)), load_no: null, ...(recogidas ? { pickup_seq: recogidas[d.id] ?? null } : {}) });");
    expect(cuerpo).toContain("await reorderStops(e.ids, e.loadNoById, undefined, desde, recogidas);");
  });
  it("la siguiente orden ya ve a la anterior dentro (se colocan una detrás de otra)", () => {
    expect(cuerpo).toContain("paradas = e.ids.map((id, i) => ({");
    expect(cuerpo).toContain("lista = nueva;");
  });
  it("no reoptimiza ni llama al optimizador", () => {
    expect(cuerpo).not.toContain("computeRoute(");
    expect(cuerpo).not.toContain("/api/optimize-route");
    expect(cuerpo).not.toContain("applyPlan(");
  });
  it("el aviso dice dónde entró y por qué, y queda en la nota de la orden", () => {
    expect(cuerpo).toContain("const aviso = avisoDelHueco({");
    expect(cuerpo).toContain("huecosMirados: r.huecosMirados, alternativa: r.siguiente, masCorto: r.masCorto,");
    expect(cuerpo).toContain("setAvisoMejorLugar([...colocadas.map((a) => t(a.en, a.es))");
    expect(cuerpo).toContain("addNote(d.id, `Best fit: ${aviso.en}`);");
  });
});

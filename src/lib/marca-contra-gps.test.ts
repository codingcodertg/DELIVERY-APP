import { describe, expect, it } from "vitest";
import { limpiaRastro, type PuntoDeRastro, type Rastro } from "./reportes-choferes/rastro";
import { informeDelDia, type EntradaDelDia, type OrdenDelDia } from "./reportes-choferes/dia";
import { marcaContraGps, marcasDelDia, marcasPorOrden, recordatorioDeMarca, resumenPorChofer, MINUTOS_DE_MARCA_TARDIA, type ParadaPorMarcar } from "./marca-contra-gps";

// Junta del 4 dic: «those marks are not okay, not accurate. He was doing it like way after». Rastros sintéticos con la forma
// de los de verdad (como en reportes-choferes.test.ts): el camión, un punto cada 10 s en marcha.
const T0 = Date.parse("2026-12-04T17:00:00Z");           // 11:00 en Texas
const min = (n: number) => T0 + n * 60_000;
const TIENDA = { lat: 26.2041, lng: -98.1686 }, PHARR = { lat: 26.1948, lng: -98.1836 }, MERCEDES = { lat: 26.1498, lng: -97.9136 }, LEJOS = { lat: 26.3, lng: -98.4 };
const CHOFER = "ernesto-id";
function viaje(a: { lat: number; lng: number }, b: { lat: number; lng: number }, m0: number, m1: number, pasoS = 10): PuntoDeRastro[] {
  const n = Math.max(1, Math.round(((m1 - m0) * 60) / pasoS));
  return Array.from({ length: n + 1 }, (_, i) => ({ t: min(m0) + i * pasoS * 1000, lat: a.lat + ((b.lat - a.lat) * i) / n, lng: a.lng + ((b.lng - a.lng) * i) / n }));
}
const parado = (p: { lat: number; lng: number }, m0: number, m1: number, pasoS = 30) => viaje(p, p, m0, m1, pasoS);
const camion = (...t: PuntoDeRastro[][]): Rastro => ({ fuente: "camion", puntos: limpiaRastro(t.flat()) });
const orden = (id: string, entrega: { lat: number; lng: number }, extra: Partial<OrdenDelDia> = {}): OrdenDelDia => ({
  id, codigo: id, tipo: "Customer", tienda: "RDZ McAllen", cliente: id, etapa: "delivered",
  recogida: { ...TIENDA, nombre: "RDZ McAllen" }, entrega: { ...entrega, nombre: id }, conRecogida: true,
  ventana: null, minRecogida: 10, minEntrega: 15, ordenEnLista: null, toques: {}, plan: {}, ...extra,
});
const toque = (m: number, porElChofer = true) => ({ t: min(m), porElChofer, lat: null, lng: null });
const dia = (ordenes: OrdenDelDia[], rastro: Rastro | null, extra: Partial<EntradaDelDia> = {}) => informeDelDia({
  fecha: "2026-12-04", zona: "America/Chicago", choferId: CHOFER, chofer: "Ernesto", ordenes, rastro, tiendas: [{ name: "RDZ McAllen", ...TIENDA }],
  tramo: () => ({ millas: 5, minutos: 12, estimado: false }), instante: (m) => Date.parse("2026-12-04T06:00:00Z") + m * 60_000, ...extra,
});

// Carga en McAllen 0–10, Pharr 25–40, Mercedes 80–100, y se va lejos.
const RUTA = camion(parado(TIENDA, 0, 10), viaje(TIENDA, PHARR, 10, 25), parado(PHARR, 25, 40), viaje(PHARR, MERCEDES, 40, 80), parado(MERCEDES, 80, 100), viaje(MERCEDES, LEJOS, 100, 160));

describe("la marca contra el GPS", () => {
  it("tocar «Entregado» estando en la parada no es tardía; tocarlo 40 min después de irse sí", () => {
    const d = dia([
      orden("pharr", PHARR, { toques: { recogio: toque(5), entrego: toque(35) } }),
      orden("merc", MERCEDES, { toques: { recogio: toque(6), entrego: toque(140) } }),   // salió a las 100, tocó a las 140
    ], RUTA);
    const porOrden = marcasPorOrden([d]);
    const pharr = porOrden.get("pharr")!.find((m) => m.tipo === "D")!;
    expect(pharr.retrasoMin).toBe(0);
    expect(pharr.tardia).toBe(false);
    expect(pharr.fuente).toBe("camion");
    const merc = porOrden.get("merc")!.find((m) => m.tipo === "D")!;
    expect(merc.retrasoMin).toBeGreaterThanOrEqual(39);
    expect(merc.retrasoMin).toBeLessThanOrEqual(41);
    expect(merc.tardia).toBe(true);
    expect(resumenPorChofer([d]).get("Ernesto")).toMatchObject({ tardias: 1 });
  });

  it("el umbral es más de 15 minutos", () => {
    expect(MINUTOS_DE_MARCA_TARDIA).toBe(15);
    const justo = dia([orden("merc", MERCEDES, { toques: { recogio: toque(6), entrego: toque(115) } })], RUTA);
    const m = marcasDelDia(justo).find((x) => x.tipo === "D")!;
    expect(m.retrasoMin).toBeLessThanOrEqual(15);
    expect(m.tardia).toBe(false);
  });

  it("paradas hechas FUERA del orden del plan: cada marca se ancla a la visita antes de su toque, no al puesto", () => {
    // Plan: Mercedes antes que Pharr; fue al revés. Y tocó Pharr tarde, ya camino a Mercedes.
    const d = dia([
      orden("merc", MERCEDES, { ordenEnLista: 1, toques: { recogio: toque(6), entrego: toque(95) } }),
      orden("pharr", PHARR, { ordenEnLista: 2, toques: { recogio: toque(5), entrego: toque(70) } }),
    ], RUTA);
    const pharr = marcasPorOrden([d]).get("pharr")!.find((m) => m.tipo === "D")!;
    expect(pharr.salida).toBeLessThan(min(45));
    expect(pharr.tardia).toBe(true);                       // salió ~40, tocó a las 70
    const merc = marcasPorOrden([d]).get("merc")!.find((m) => m.tipo === "D")!;
    expect(merc.tardia).toBe(false);                       // tocó estando en Mercedes
  });

  it("si la cerró otra persona (escritorio) no se le cuenta al chofer", () => {
    const d = dia([orden("merc", MERCEDES, { toques: { recogio: toque(6), entrego: toque(150, false) } })], RUTA);
    expect(marcasDelDia(d).filter((m) => m.tipo === "D")).toHaveLength(0);
    expect(resumenPorChofer([d]).get("Ernesto")?.tardias).toBe(0);
  });

  it("sin rastro no se compara nada (no se inventa)", () => {
    const d = dia([orden("merc", MERCEDES, { toques: { recogio: toque(6), entrego: toque(150) } })], null);
    expect(d.paradas.every((p) => marcaContraGps(p, d) === null)).toBe(true);
  });

  it("si el rastro acaba dentro de la parada (no se vio irse), no se acusa", () => {
    const corto = camion(parado(TIENDA, 0, 10), viaje(TIENDA, MERCEDES, 10, 60), parado(MERCEDES, 60, 70));
    const d = dia([orden("merc", MERCEDES, { toques: { recogio: toque(6), entrego: toque(120) } })], corto);
    const m = marcasDelDia(d).find((x) => x.tipo === "D");
    expect(m).toBeDefined();
    expect(m!.salidaSinVer).toBe(true);
    expect(m!.tardia).toBe(false);
    // Y la recogida, que empieza el rastro (no se vio llegar) pero sí se vio irse, NO queda en duda.
    expect(marcasDelDia(d).find((x) => x.tipo === "P")?.salidaSinVer).toBe(false);
  });
});

describe("el recordatorio en «Mi ruta»", () => {
  const paradas: ParadaPorMarcar[] = [
    { clave: "D:pharr", ordenId: "pharr", tipo: "D", nombre: "Pharr", ...PHARR },
    { clave: "D:merc", ordenId: "merc", tipo: "D", nombre: "Mercedes", ...MERCEDES },
  ];
  const tel = (...t: PuntoDeRastro[][]) => t.flat().filter((_, i) => i % 3 === 0);   // el teléfono, cada ~30 s

  it("lleva 2 min o más en una parada sin marcar: «estás en X»", () => {
    const r = recordatorioDeMarca(paradas, tel(viaje(TIENDA, PHARR, 0, 15), parado(PHARR, 15, 20, 10)), min(20));
    expect(r).toMatchObject({ tipo: "en_la_parada", parada: { ordenId: "pharr" } });
  });

  it("recién llegado (menos de 2 min) todavía no avisa", () => {
    expect(recordatorioDeMarca(paradas, tel(viaje(TIENDA, PHARR, 0, 15), parado(PHARR, 15, 16, 10)), min(16))).toBeNull();
  });

  it("estuvo en Pharr y se fue sin marcarla: «saliste de X sin marcarla»", () => {
    const r = recordatorioDeMarca(paradas, tel(parado(PHARR, 0, 10, 10), viaje(PHARR, MERCEDES, 10, 40)), min(40));
    expect(r).toMatchObject({ tipo: "se_fue_sin_marcar", parada: { ordenId: "pharr" } });
  });

  it("si ya está en otra parada, manda la de ahora", () => {
    const r = recordatorioDeMarca(paradas, tel(parado(PHARR, 0, 10, 10), viaje(PHARR, MERCEDES, 10, 40), parado(MERCEDES, 40, 45, 10)), min(45));
    expect(r).toMatchObject({ tipo: "en_la_parada", parada: { ordenId: "merc" } });
  });

  it("una parada ya marcada no está en la lista: nada que recordar", () => {
    expect(recordatorioDeMarca(paradas.slice(1), tel(parado(PHARR, 0, 10, 10), viaje(PHARR, LEJOS, 10, 40)), min(40))).toBeNull();
  });

  it("con la posición vieja (más de 10 min) no afirma que siga en la parada", () => {
    expect(recordatorioDeMarca(paradas, tel(parado(PHARR, 0, 10, 10)), min(30))).toBeNull();
  });

  it("pasar por delante no cuenta", () => {
    const pasa = tel(viaje({ lat: PHARR.lat - 0.03, lng: PHARR.lng }, { lat: PHARR.lat + 0.03, lng: PHARR.lng }, 0, 6, 5));
    expect(recordatorioDeMarca(paradas, pasa, min(10))).toBeNull();
  });
});

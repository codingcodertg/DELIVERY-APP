import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cacheEnMemoria } from "@/lib/route-times/tiempos";
import type { ProveedorDeTiempos } from "@/lib/route-times/proveedores";
import { planificaElDia, resumenDelPlan } from "./borrador";
import { type DatosDelDia } from "./entrada";
import { estadoDeParadas, revalida } from "./ajuste";
import { fueraConPorque, fraseDelRelevo, MOTIVO_ESPERA_AL_RELEVO } from "./porque";

/**
 * «Planificar el día» y los relevos (D-NEXT, extiende D-994): el paso b no sale de la tienda de relevo antes de que el paso a
 * llegue (+1 h). Todo inventado: tiendas, choferes, órdenes y coordenadas.
 *
 * El caso real que lo destapó tenía dos relevos y los dos salieron al revés: el chofer sale de la tienda de relevo, así que
 * cargar ahí el paso b nada más empezar, entregarlo de camino y volver con el paso a era lo más corto.
 */
const MARGEN = 60;
type O = DatosDelDia["ordenes"][number];
/** Un minuto por centésima de grado, en línea recta. Sin red. */
const proveedor = (conTrafico = false): ProveedorDeTiempos => {
  const t = (a: { lat: number; lng: number }, b: { lat: number; lng: number }, k = 1) => { const d = Math.hypot(a.lat - b.lat, a.lng - b.lng) * 100; return { minutos: Math.round(d * k), millas: Math.round(d * 70) / 100 }; };
  return { nombre: "osrm", conTrafico, async matriz(os, ds) { return os.map((a) => ds.map((b) => t(a, b))); }, async tramo(a, b) { return t(a, b, 1.3); } };
};
const TIENDAS = [
  { name: "Tienda Centro", address: "1 Calle", lat: 30, lng: -90 },
  { name: "Tienda Este", address: "2 Calle", lat: 30, lng: -89.4 },
  { name: "Tienda Sur", address: "3 Calle", lat: 29.9, lng: -89.4 },
];
const orden = (id: string, extra: Partial<O>): O => ({
  id, stage: "approved", order_code: id.toUpperCase(), order_type: "ACliente", store: "Tienda Centro", pickup_name: "Tienda Centro", delivery_name: null,
  delivery_lat: 30, delivery_lng: -89.5, delivery_windows: null, est_pallets: 2, actual_pallets: null, pickup_duration: null, delivery_duration: null,
  assigned_driver: null, input_date: "2026-03-03", input_time: "0900", account: null, customer_type: null, is_training: false, updated_at: "2026-03-03T15:00:00.000000+00:00", ...extra,
});
const pasoA = (n: number, tienda: string, extra: Partial<O> = {}) => orden(`a${n}`, { order_no: 100 + n, relay_step: 1, store: tienda, pickup_name: tienda, delivery_name: "Tienda Centro", delivery_lat: 30, delivery_lng: -90, ...extra });
const pasoB = (n: number, extra: Partial<O> = {}) => orden(`b${n}`, { order_no: 100 + n, relay_step: 2, delivery_lng: -89.45 - n / 100, ...extra });
const datos = (ordenes: O[], choferes: { id: string; base: string; fin?: string }[], extra: Partial<DatosDelDia> = {}): DatosDelDia => ({
  ordenes, choferes: choferes.map((c) => ({ id: c.id, full_name: `Chofer ${c.id}`, role: "driver" as const })),
  ajustesDeChofer: choferes.map((c) => ({ profile_id: c.id, base_store: c.base, capacity_pallets: 10, shift_start: "08:00", shift_end: c.fin ?? "20:00", returns_to_base: true, routable: true })),
  settings: { stores: TIENDAS, order_type_rules: { ACliente: { storeToStore: false } } }, ...extra,
});
const planifica = (d: DatosDelDia, conTrafico = false) => planificaElDia(d, "2026-03-04", "America/Chicago", { cache: cacheEnMemoria(), proveedores: [proveedor(conTrafico)], ahoraISO: "2026-03-02T12:00:00.000Z" });
type Borrador = Awaited<ReturnType<typeof planifica>>;
/** Cuándo se EMPIEZA a cargar (la llegada más la espera) y cuándo llega la entrega. */
const carga = (b: Borrador, id: string) => { const p = b.paradas.find((x) => x.delivery_id === id && x.kind === "P"); return p ? p.eta + p.wait_min : null; };
const llega = (b: Borrador, id: string) => b.paradas.find((x) => x.delivery_id === id && x.kind === "D")?.eta ?? null;
const chofer = (b: Borrador, id: string) => b.paradas.find((x) => x.delivery_id === id)?.driver_id ?? null;
const enOrden = (b: Borrador, n = 1) => { const p = carga(b, `b${n}`), a = llega(b, `a${n}`); expect(p).not.toBeNull(); expect(a).not.toBeNull(); expect(p!).toBeGreaterThanOrEqual(a! + MARGEN); };
const UNO = [{ id: "c1", base: "Tienda Centro" }];

describe("los dos relevos que salían al revés", () => {
  for (const conTrafico of [false, true]) it(`el mismo chofer lleva los dos pasos: primero el a, y el b una hora después${conTrafico ? " (con tráfico)" : ""}`, async () => {
    const b = await planifica(datos([pasoA(1, "Tienda Este"), pasoB(1), pasoA(2, "Tienda Sur"), pasoB(2), orden("x", { delivery_lng: -89.8 })], UNO), conTrafico);
    expect(b.plan.result.sinAsignar).toEqual([]);
    enOrden(b, 1); enOrden(b, 2);
    expect(b.plan.result.relevos).toBeUndefined();
  });
});

describe("los relevos del plan", () => {
  const DOS = [{ id: "c1", base: "Tienda Centro" }, { id: "c2", base: "Tienda Este" }];
  it("con choferes distintos, el b espera a la llegada del a en la OTRA ruta", async () => {
    const b = await planifica(datos([pasoA(1, "Tienda Este", { assigned_driver: "Chofer c2" }), pasoB(1, { assigned_driver: "Chofer c1" })], DOS));
    expect([chofer(b, "a1"), chofer(b, "b1")]).toEqual(["c2", "c1"]);
    enOrden(b);
  });
  it("el paso a ya entregado no pone espera", async () => {
    const d = datos([pasoB(1)], UNO);
    const solo = await planifica(d), con = await planifica({ ...d, pasosDelRelevo: [{ id: "a1", order_no: 101, relay_step: 1, stage: "delivered", is_training: false }] });
    expect(con).toEqual(solo);
    expect(carga(con, "b1")).toBe(8 * 60);
  });
  it("el paso a sin hora en el plan (va en camino, o en una ruta bloqueada): no se inventa una; el b se planifica y se avisa", async () => {
    const camino = await planifica(datos([pasoB(1)], UNO, { pasosDelRelevo: [{ id: "a1", order_no: 101, relay_step: 1, stage: "picked_up", is_training: false }] }));
    const bloqueada = await planifica(datos([pasoA(1, "Tienda Este", { assigned_driver: "Chofer c2" }), pasoB(1)], DOS, { bloqueadas: ["Chofer c2"] }));
    for (const b of [camino, bloqueada]) {
      expect(chofer(b, "b1")).toBe("c1");
      expect(b.plan.result.relevos).toEqual([{ paso: "b1", anterior: "a1", recogida: 8 * 60, llegadaDelAnterior: null }]);
      expect(fraseDelRelevo(b.plan.result.relevos![0], "es")).toContain("no tiene hora");
      expect(fraseDelRelevo(b.plan.result.relevos![0], "en")).toContain("has no time");
    }
  });
  it("si después del a ya no cabe, el b se queda fuera y dice que es por el relevo", async () => {
    const b = await planifica(datos([pasoA(1, "Tienda Este", { assigned_driver: "Chofer c2" }), pasoB(1, { assigned_driver: "Chofer c1" })], [{ ...DOS[0], fin: "11:00" }, DOS[1]]));
    expect(chofer(b, "a1")).toBe("c2");
    expect(b.plan.result.sinAsignar).toEqual([{ orden: "b1", motivo: "espera_al_relevo" }]);
    expect(fueraConPorque(b.plan.result.sinAsignar, [])[0]).toMatchObject({ id: "b1", motivo: "espera_al_relevo", remedio: "paso_a_primero" });
  });
  it("lo que fijó una persona no se mueve ni se quita: si va al revés, se avisa", async () => {
    const fijadas = { c1: [{ orden: "b1", tipo: "P" as const }, { orden: "b1", tipo: "D" as const }, { orden: "a1", tipo: "P" as const }, { orden: "a1", tipo: "D" as const }] };
    const b = await planifica(datos([pasoA(1, "Tienda Este"), pasoB(1)], UNO, { fijadas }));
    expect(b.paradas.map((p) => `${p.kind}:${p.order_ref}`)).toEqual(["P:b1", "D:b1", "P:a1", "D:a1"]);
    const [r] = b.plan.result.relevos!;
    expect(r).toMatchObject({ paso: "b1", anterior: "a1", recogida: 8 * 60, llegadaDelAnterior: llega(b, "a1") });
  });
  it("un paso fijado en su sitio espera al a", async () => {
    const b = await planifica(datos([pasoA(1, "Tienda Este"), pasoB(1)], DOS, { fijadas: { c1: [{ orden: "b1", tipo: "P" }, { orden: "b1", tipo: "D" }] } }));
    expect(chofer(b, "b1")).toBe("c1");
    enOrden(b);
  });
  it("mismo día, mismo plan; y sin relevos no se guarda nada nuevo", async () => {
    const d = datos([pasoA(1, "Tienda Este"), pasoB(1), pasoA(2, "Tienda Sur"), pasoB(2)], DOS);
    expect(await planifica(d)).toEqual(await planifica({ ...d, ordenes: [...d.ordenes].reverse() }).then((r) => ({ ...r, plan: { ...r.plan, input: { ...r.plan.input, ordenes: [...r.plan.input.ordenes].reverse(), puntos: r.plan.input.puntos, entrada: { ...r.plan.input.entrada, ordenes: [...r.plan.input.entrada.ordenes].reverse() } } } })));
    const sin = await planifica(datos([orden("x", {})], UNO));
    expect("relevos" in sin.plan.input.entrada || "relevos" in sin.plan.result).toBe(false);
  });
  it("al ajustar a mano, la espera se mide otra vez con la ruta nueva", async () => {
    const b = await planifica(datos([pasoA(1, "Tienda Este", { assigned_driver: "Chofer c2" }), pasoB(1, { assigned_driver: "Chofer c1" }), orden("x", { assigned_driver: "Chofer c2", store: "Tienda Este", pickup_name: "Tienda Este", delivery_lat: 30.3, delivery_lng: -89.4 })], DOS));
    const estado = estadoDeParadas(b.paradas);
    const c2 = [...estado.secuencias.c2.filter((p) => p.orden === "x"), ...estado.secuencias.c2.filter((p) => p.orden === "a1")];
    const r = revalida(b.plan, { ...estado, secuencias: { ...estado.secuencias, c2 } }, "p", TIENDAS);
    const nuevo = { plan: r.plan, paradas: r.paradas };
    expect(llega(nuevo, "a1")).not.toBe(llega(b, "a1"));
    expect(carga(nuevo, "b1")).toBe(llega(nuevo, "a1")! + MARGEN);
    expect(r.plan.input.entrada.ordenes.find((o) => o.id === "b1")!.recogidaDesde).toBe(llega(nuevo, "a1")! + MARGEN);
  });
});

describe("la pantalla del plan dice los relevos (D-NEXT)", () => {
  it("las frases, en los dos idiomas", () => {
    const tarde = { paso: "b1", anterior: "a1", recogida: 8 * 60, llegadaDelAnterior: 9 * 60 + 5 }, sinHora = { ...tarde, llegadaDelAnterior: null };
    expect(fraseDelRelevo(tarde, "en")).toBe("Leg B is picked up at 08:00, before its leg A arrives (09:05) plus 60 min.");
    expect(fraseDelRelevo(tarde, "es")).toBe("Paso b a recoger a las 08:00, antes de que su paso a llegue (09:05) más 60 min.");
    expect(fraseDelRelevo(sinHora, "en")).toBe("Leg B is picked up at 08:00, but its leg A has no time in this plan: confirm it has arrived before sending the driver.");
    expect(fraseDelRelevo(sinHora, "es")).toBe("Paso b a recoger a las 08:00, pero su paso a no tiene hora en este plan: confirme que ya llegó antes de mandarlo.");
    expect(MOTIVO_ESPERA_AL_RELEVO).toEqual(["its relay's leg A doesn't arrive in time to take it today", "su paso a no llega a tiempo para llevarla hoy"]);
  });
  it("el resumen lleva los relevos solo si hay alguno que avisar", async () => {
    const aviso = await planifica(datos([pasoB(1)], UNO, { pasosDelRelevo: [{ id: "a1", order_no: 101, relay_step: 1, stage: "picked_up", is_training: false }] }));
    expect(resumenDelPlan(aviso.plan, aviso.paradas.length).relevos).toEqual(aviso.plan.result.relevos);
    const sin = await planifica(datos([orden("x", {})], UNO));
    expect("relevos" in resumenDelPlan(sin.plan, sin.paradas.length)).toBe(false);
  });
  it("«Fuera de este plan» tiene su motivo, y el aviso se pinta con la frase de la librería", () => {
    const panel = readFileSync("src/components/PlanDelDia.tsx", "utf8").replace(/\s+/g, " ");
    expect(panel).toContain("espera_al_relevo: MOTIVO_ESPERA_AL_RELEVO,");
    expect(panel).toContain("paso_a_primero: [");
    expect(panel).toContain("{(r.relevos?.length ?? 0) > 0 && ( <div className=\"hint\" data-plan-relevos");
    expect(panel).toContain("{r.relevos!.map((x) => `${nombreDeOrden(x.paso)}: ${fraseDelRelevo(x, lang)}`).join(\" \")}");
  });
});

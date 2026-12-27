import { describe, expect, it } from "vitest";
import { AJUSTES_DE_MUESTRA, ORDEN, P, hoyDe, ordenesDeMuestra } from "./muestra-de-registros";
import { cuantasParadas, decideLaRuta, filtroDeLasQueAbro, ordenBreve, paradasDeLaRuta, puedoAbrir, veoAlChofer, type OrdenQueDecide, type Yo } from "./registros-reglas";

const AHORA = Date.parse("2026-12-27T18:00:00Z"), HOY = hoyDe(AHORA), TODAS = ordenesDeMuestra(AHORA), A = AJUSTES_DE_MUESTRA;
const yo = (role: Yo["role"], store: string | null = "Tienda Norte", id = P(2), nombre = "Quien Mira"): Yo => ({ id, role, store, nombre });
const BRUNO = { id: P(3), nombre: "Bruno Ejemplo" }, HUGO = { id: P(9), nombre: "Hugo Simulado" };
const una = (id: string) => TODAS.find((d) => d.id === id)!;
const lineas = (quien: Yo, c = BRUNO, dia = HOY) => {
  const d = decideLaRuta(quien, A, c, dia, TODAS);
  return d.ve ? paradasDeLaRuta(quien, A, c, d.ordenes, d.entera) : null;
};

describe("órdenes", () => {
  it("ventas abre las suyas y los borradores; los demás, todas; nadie, ninguna", () => {
    const abre = (y: Yo | null) => TODAS.filter((d) => puedoAbrir(y, d)).map((d) => d.id);
    expect(abre(yo("sales"))).toEqual([ORDEN.entregada, ORDEN.pendiente, ORDEN.manana, ORDEN.anulada, ORDEN.borrador]);
    for (const r of ["admin", "manager", "logistics", "warehouse", "driver", "accounting"] as const) expect(abre(yo(r))).toHaveLength(TODAS.length);
    expect(abre(null)).toEqual([]);
  });
  it("el filtro de la búsqueda dice lo mismo que la regla", () => {
    const quien = yo("sales");
    expect(filtroDeLasQueAbro(quien)).toBe(`stage.eq.draft,created_by.eq.${quien.id},assigned_sales_rep.eq.${quien.id}`);
    expect(filtroDeLasQueAbro(yo("accounting"))).toBeNull();
    for (const stage of ["draft", "approved", "canceled"] as const) for (const created_by of [quien.id, "otro", null]) for (const assigned_sales_rep of [quien.id, "otro", null]) {
      const d = { id: "x", stage, created_by, assigned_sales_rep } as OrdenQueDecide;
      const pasa = filtroDeLasQueAbro(quien)!.split(",").some((x) => { const [k, , v] = x.split("."); return d[k as keyof OrdenQueDecide] === v; });
      expect(pasa, JSON.stringify(d)).toBe(puedoAbrir(quien, d));
    }
  });
  it("la ficha: factura y código; PO; solo código; anulada", () => {
    expect(ordenBreve(una(ORDEN.entregada))).toEqual({ id: ORDEN.entregada, numero: "DEMO-1001", codigo: "#DM101", cliente: "Cliente Inventado Uno", etapa: "delivered", dia: HOY, anulada: false });
    expect(ordenBreve(una(ORDEN.manana))).toMatchObject({ numero: "PO 7001", codigo: "#DM104" });
    expect(ordenBreve(una(ORDEN.intertienda))).toMatchObject({ numero: "#DM106", codigo: null, cliente: null });
    expect(ordenBreve(una(ORDEN.anulada)).anulada).toBe(true);
  });
});

describe("a qué choferes veo", () => {
  const ve = (y: Yo) => [BRUNO, HUGO].map((c) => veoAlChofer(y, A, c));
  it("los de «Ruta de hoy»: admin, logística y gerencia a todos; el dedicado de otra tienda, no; su tienda, solo a él", () => {
    for (const r of ["admin", "logistics", "manager"] as const) expect(ve(yo(r))).toEqual([true, true]);
    for (const r of ["sales", "warehouse", "accounting"] as const) expect(ve(yo(r))).toEqual([true, false]);
    expect(ve(yo("sales", "Tienda Sur"))).toEqual([false, true]);
  });
  it("un chofer, solo a sí mismo; y a sí mismo siempre, aunque sea dedicado de otra tienda", () => {
    expect(ve(yo("driver", "Almacén", BRUNO.id, BRUNO.nombre))).toEqual([true, false]);
    expect(ve(yo("driver", "Almacén", HUGO.id, HUGO.nombre))).toEqual([false, true]);
  });
});

describe("rutas", () => {
  it("lo hecho primero y luego lo pendiente, con la cuenta; ni la anulada ni las de otro día", () => {
    const l = lineas(yo("admin"))!;
    expect(l.map((p) => [p.clase, p.numero, p.hecha, p.a_bordo_despues])).toEqual([
      ["recogida", "DEMO-1001", true, 3], ["recogida", "DEMO-1002", true, 7], ["entrega", "DEMO-1001", true, 4],
      ["entrega", "DEMO-1002", false, 0], ["recogida", "DEMO-1003", false, 1.5], ["entrega", "DEMO-1003", false, 0],
    ]);
    const d = una(ORDEN.entregada);
    expect(l[0]).toMatchObject({ lugar: "Tienda Norte", ventana: null, llego_en: null, hecha_en: d.pickup_gps_at });
    expect(l[2]).toMatchObject({ lugar: "Pueblo Centro", ventana: "08:00-10:00", llego_en: d.arrived_at, hecha_en: d.pod_delivered_at, cliente: "Cliente Inventado Uno" });
    expect(new Set(l.map((p) => p.clave)).size).toBe(l.length);
  });
  it("de la que no puedo abrir: qué es, si está hecha y su etapa; ni código, ni tienda, ni ventana, ni pallets, aunque la fila los trajera", () => {
    const todas = lineas(yo("sales"))!, ajenas = todas.filter((p) => p.orden_id === ORDEN.ajena);
    expect(ajenas.map((p) => p.clase)).toEqual(["recogida", "entrega"]);
    for (const p of ajenas) {
      expect(p).toEqual({ clave: (p.clase === "entrega" ? "D|" : "P|") + ORDEN.ajena, clase: p.clase, orden_id: ORDEN.ajena, hecha: p.hecha, etapa: "picked_up",
        numero: "", codigo: null, cliente: null, lugar: null, ventana: null, llego_en: null, hecha_en: null, pallets: null, a_bordo_despues: null, puedo_abrir: false });
    }
    expect(JSON.stringify(ajenas)).not.toMatch(/DM102|DEMO-1002|Inventado|Pueblo|Tienda|10:00|\b4\b/);
  });
  it("con una parada cerrada, lo que queda a bordo no se da en ninguna línea: restando saldrían sus pallets", () => {
    const todas = lineas(yo("sales"))!;
    expect(todas.map((p) => p.a_bordo_despues)).toEqual([null, null, null, null, null, null]);
    // Las que sí abro siguen con lo suyo.
    expect(todas.filter((p) => p.puedo_abrir).map((p) => [p.numero, p.pallets])).toEqual([["DEMO-1001", 3], ["DEMO-1001", 3], ["DEMO-1003", 1.5], ["DEMO-1003", 1.5]]);
    // Y quien las abre todas conserva la cuenta.
    expect(lineas(yo("admin"))!.every((p) => p.a_bordo_despues !== null)).toBe(true);
  });
  it("si de una orden que abro no llegó su código, se trata como cerrada: no se inventa un nombre", () => {
    const d = decideLaRuta(yo("admin"), A, BRUNO, HOY, TODAS);
    const sin = d.ve ? d.ordenes.map((o) => (o.id === ORDEN.pendiente ? { ...o, order_no: undefined, order_code: undefined } : o)) : [];
    const l = paradasDeLaRuta(yo("admin"), A, BRUNO, sin as never, true);
    expect(l.filter((p) => p.orden_id === ORDEN.pendiente).map((p) => [p.puedo_abrir, p.numero, p.pallets])).toEqual([[false, "", null], [false, "", null]]);
    expect(l.every((p) => p.a_bordo_despues === null)).toBe(true);
  });
  it("dónde recoge: el nombre del sitio si puedo abrirla; si no, nada", () => {
    const con = TODAS.map((d) => ({ ...d, pickup_name: "Proveedor Inventado" }));
    const d = decideLaRuta(yo("sales"), A, BRUNO, HOY, con);
    const l = d.ve ? paradasDeLaRuta(yo("sales"), A, BRUNO, d.ordenes, d.entera).filter((p) => p.clase === "recogida") : [];
    expect(l.map((p) => [p.orden_id, p.lugar])).toEqual([[ORDEN.entregada, "Proveedor Inventado"], [ORDEN.ajena, null], [ORDEN.pendiente, "Proveedor Inventado"]]);
  });
  it("de un chofer que no veo, solo la Intertienda que viene a mi tienda, sin la cuenta; si no hay, no está disponible", () => {
    const l = lineas(yo("sales"), HUGO)!;
    expect(l.map((p) => [p.orden_id, p.a_bordo_despues])).toEqual([[ORDEN.intertienda, null], [ORDEN.intertienda, null]]);
    expect(lineas(yo("manager"), HUGO)!.find((p) => p.orden_id === ORDEN.intertienda && p.clase === "entrega")!.lugar).toBe("Tienda Norte");
    expect(lineas(yo("accounting", "Oficina"), HUGO)).toBeNull();
    expect(lineas(yo("sales"), HUGO, "2026-12-28")).toBeNull();
  });
  it("del que veo y no lleva nada: ruta sin paradas", () => expect(lineas(yo("admin"), HUGO, "2026-12-28")).toEqual([]));
  it("el resumen cuenta lo mismo que mide la ruta entera", () => {
    for (const [c, dia] of [[BRUNO, HOY], [BRUNO, "2026-12-28"], [HUGO, HOY], [HUGO, "2026-12-28"]] as const) for (const y of [yo("admin"), yo("sales")]) {
      const d = decideLaRuta(y, A, c, dia, TODAS);
      if (d.ve) expect(cuantasParadas(d.ordenes)).toBe(lineas(y, c, dia)!.length);
    }
  });
});

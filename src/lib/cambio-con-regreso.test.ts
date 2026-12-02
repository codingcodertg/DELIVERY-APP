import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { conRegresos, cuentaConRegresos, devueltoTrasCadaFila, etiquetaDelRegreso, excesosConRegresos, patchDelRegreso, regresoPendiente, tiendaDelRegreso, textoDeLaParadaR } from "./cambio-con-regreso";
import { cambiosDeLaLista, escrituraDeLaLista, listaDelChofer } from "./lista-unica";
import { mideLaLista, optimizaLaLista, type EntradaDeOptimizar } from "./optimiza-la-ruta";
import { entradaDeOptimizar } from "./optimizar-desde-el-gestor";

// La orden 100747 del dueño: RDZ Edinburg → Brushline Rd (Edinburg), 4 pallets, un cambio con regreso.
const o747 = { id: "747", store: "RDZ Edinburg", pickup_name: null, est_pallets: 4, route_seq: 1, has_return: true, return_pallets: 3, stage: "ready" };
const otra = { id: "b", store: "RDZ Pharr", pickup_name: null, est_pallets: 5, route_seq: 2, stage: "ready" };

describe("cambio con regreso (367)", () => {
  it("la tienda del regreso es la elegida, o la de recogida", () => {
    expect(tiendaDelRegreso(o747)).toBe("RDZ Edinburg");
    expect(tiendaDelRegreso({ ...o747, pickup_name: "RDZ Pharr" })).toBe("RDZ Pharr");
    expect(tiendaDelRegreso({ ...o747, return_store: "RDZ Weslaco" })).toBe("RDZ Weslaco");
    expect(textoDeLaParadaR(o747, false)).toBe("Drop returned material at RDZ Edinburg");
  });

  it("pendiente hasta que se marca dejado; nunca en una anulada", () => {
    expect(regresoPendiente(o747)).toBe(true);
    expect(regresoPendiente({ ...o747, return_dropped_at: "2026-12-02T15:00:00Z" })).toBe(false);
    expect(regresoPendiente({ ...o747, stage: "canceled" })).toBe(false);
    expect(regresoPendiente({ ...o747, has_return: false })).toBe(false);
  });

  it("la R va justo detrás de su D, y lo escrito sigue siendo solo P y D", () => {
    const lista = listaDelChofer([o747, otra], 10);
    const conR = conRegresos(lista, [o747, otra]);
    expect(conR.map((p) => `${p.tipo}:${p.tipo === "P" ? p.ordenes[0] : p.orden}`)).toEqual(["P:747", "P:b", "D:747", "R:747", "D:b"]);
    expect(conR[3]).toEqual({ tipo: "R", orden: "747", tienda: "RDZ Edinburg" });
    expect(escrituraDeLaLista(lista, 0).ids).toEqual(["747", "b"]);
  });

  it("una ya entregada con regreso pendiente lleva su R primero", () => {
    const conR = conRegresos(listaDelChofer([otra], 10), [otra], [{ ...o747, stage: "delivered" }]);
    expect(conR[0]).toEqual({ tipo: "R", orden: "747", tienda: "RDZ Edinburg" });
  });

  it("la cuenta: en la D −entregado +devuelto, en la R −devuelto; vuelve a 0", () => {
    const lista = listaDelChofer([o747, otra], 10);
    const porId = new Map([o747, otra].map((o) => [o.id, o]));
    const c = cuentaConRegresos(cambiosDeLaLista(lista, [o747, otra]), devueltoTrasCadaFila(lista, porId), 10);
    expect(c.deFila.map((f) => f.despues)).toEqual([4, 9, 8, 0]);   // D747: 9 − 4 + 3 = 8
    expect(c.deRegreso[2]?.cambio).toBe(-3);
    expect(c.deRegreso[2]?.despues).toBe(5);
    expect(c.cuenta.totales.finalNoCero).toBe(false);
    expect(c.cuenta.totales.cargaMaxima).toBe(9);
  });

  it("la capacidad cuenta lo devuelto: con camión de 8, se pasa en la D", () => {
    const lista = listaDelChofer([o747, otra], 10);
    expect(excesosConRegresos(lista, [o747, otra], 9)).toBe(0);
    expect(excesosConRegresos(lista, [o747, { ...otra, est_pallets: 6 }], 10)).toBe(0);
    expect(excesosConRegresos(lista, [{ ...o747, return_pallets: 6 }, otra], 10)).toBe(1); // 9 − 4 + 6 = 11
  });

  it("previas: lo devuelto va a bordo desde la salida y la R lo baja", () => {
    const c = cuentaConRegresos([5, -5], [0, 0], 10, 0, [3]);
    expect(c.previas[0].antes).toBe(3);
    expect(c.previas[0].despues).toBe(0);
    expect(c.cuenta.totales.finalNoCero).toBe(false);
  });

  it("etiqueta y lo que se escribe", () => {
    expect(etiquetaDelRegreso("D3")).toBe("R3");
    expect(patchDelRegreso({ activo: true, pallets: 2.5, tienda: " ", nota: "" })).toEqual({ has_return: true, return_pallets: 2.5, return_store: null, return_note: null });
    expect(patchDelRegreso({ activo: false, pallets: 3, tienda: "x", nota: "y" })).toEqual({ has_return: false, return_pallets: null, return_store: null, return_note: null });
  });
});

describe("el optimizador y la medida cuentan la R", () => {
  const tiendas: Record<string, { lat: number; lng: number }> = { "RDZ Edinburg": { lat: 26.30, lng: -98.16 }, "RDZ Pharr": { lat: 26.19, lng: -98.18 } };
  const ordenes = [
    { ...o747, delivery_lat: 26.40, delivery_lng: -98.10 },
    { ...otra, delivery_lat: 26.20, delivery_lng: -98.30 },
  ];
  const entrada = (os: typeof ordenes): EntradaDeOptimizar => entradaDeOptimizar({
    lista: listaDelChofer(os, 10), ordenes: os, base: tiendas["RDZ Pharr"], capacidad: 10,
    coordsDeTienda: (n) => (n ? tiendas[n] ?? null : null), esEstrecha: () => false, salidaMin: 480,
  });

  it("la entrada lleva la R de la entrega con regreso", () => {
    const e = entrada(ordenes);
    expect(e.regresos?.map((r) => (r ? r.pallets : null))).toEqual([null, null, 3, null]);
  });

  it("el tramo a la tienda suma millas y minutos", () => {
    const con = mideLaLista(entrada(ordenes));
    const sin = mideLaLista(entrada(ordenes.map((o) => ({ ...o, has_return: false }))));
    expect(con.millas).toBeGreaterThan(sin.millas);
    expect(con.minutos).toBeGreaterThan(sin.minutos);
  });

  it("lo devuelto pesa en la capacidad del optimizador", () => {
    const e = entrada([{ ...ordenes[0], return_pallets: 8 }, ordenes[1]]);
    expect(mideLaLista(e).exceso).toBeGreaterThan(0);
  });

  it("optimizar no rompe nada con R (la lista que sale sigue siendo P/D, precedencia intacta)", () => {
    const r = optimizaLaLista(entrada(ordenes));
    expect(r.paradas.every((p) => p.tipo === "P" || p.tipo === "D")).toBe(true);
    expect(r.paradas).toHaveLength(4);
  });
});

describe("367: la base pone quién y cuándo se dejó lo devuelto", () => {
  const sql = readFileSync("supabase/migrations/367_cambio_con_regreso.sql", "utf8").replace(/\s+/g, " ");
  it("el chofer marca: la hora y el nombre los pone la base", () => {
    expect(sql).toContain("NEW.return_dropped_at := now(); -- 367 NEW.return_dropped_by := auth.uid(); -- 367");
  });
  it("al crear, nulo; cualquier otro rol o escritura deja lo que había", () => {
    expect(sql).toContain("if TG_OP = 'INSERT' then -- 367 NEW.return_dropped_at := null; -- 367 NEW.return_dropped_by := null;");
    expect(sql).toContain("else -- 367 NEW.return_dropped_at := OLD.return_dropped_at; -- 367 NEW.return_dropped_by := OLD.return_dropped_by; -- 367 end if; -- 367");
  });
  it("va antes de la salida de admin (el admin tampoco lo escribe a mano)", () => {
    expect(sql.indexOf("NEW.return_dropped_at := now()")).toBeLessThan(sql.indexOf("if r = 'admin' then return NEW; end if;"));
  });
});

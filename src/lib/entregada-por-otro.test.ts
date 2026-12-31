import { describe, expect, it } from "vitest";
import { diaDeLaOrden, esFechaISO, horaRegistrada, LARGO_MAX_QUIEN, notaDeCambioDeEntrega, parcheDeCambioDeEntrega, queCambia, sugerenciasDeQuien, validaCambioDeEntrega } from "./entregada-por-otro";

// 23:30 del 24 de noviembre en Texas (UTC-6) cae el 25 en UTC: el día que cuenta es el de Texas.
const ENTREGA_TARDE = "2026-11-25T05:30:00.000Z";

describe("sugerenciasDeQuien", () => {
  it("pone «Warehouse <tienda>» primero, con la tienda tal cual viene en la orden", () => {
    expect(sugerenciasDeQuien("RDZ Brownsville", ["Max", "Ana"], "Max")).toEqual(["Warehouse RDZ Brownsville", "Ana"]);
  });
  it("no repite el prefijo si la tienda ya lo trae", () => {
    expect(sugerenciasDeQuien("Warehouse BRO", [], null)).toEqual(["Warehouse BRO"]);
  });
  it("quita el chofer actual y los duplicados sin importar mayúsculas", () => {
    expect(sugerenciasDeQuien("BRO", ["max", "MAX", "Ana", "ana"], "Max")).toEqual(["Warehouse BRO", "Ana"]);
  });
  it("sin tienda no sugiere «Warehouse» vacío", () => {
    expect(sugerenciasDeQuien(null, ["Ana"], undefined)).toEqual(["Ana"]);
    expect(sugerenciasDeQuien("  ", [], undefined)).toEqual([]);
  });
});

describe("esFechaISO", () => {
  it("acepta años bisiestos y rechaza fechas que no existen", () => {
    expect(esFechaISO("2028-02-29")).toBe(true);
    expect(esFechaISO("2027-02-29")).toBe(false);
  });
});

const ORDEN = { assigned_driver: "Max", delivery_date: "2026-11-25", pod_delivered_at: "2026-11-25T18:05:00.000Z" }; // 12:05 en Texas
const SIN_HORA = { ...ORDEN, pod_delivered_at: null };
const HOY = "2026-11-25";

describe("validaCambioDeEntrega", () => {
  it("vale cambiar solo el día, solo quién, o las dos cosas", () => {
    expect(validaCambioDeEntrega(ORDEN, { quien: "", dia: "2026-11-24", hoy: HOY })).toBeNull();
    expect(validaCambioDeEntrega(ORDEN, { quien: "Warehouse BRO", dia: "2026-11-25", hoy: HOY })).toBeNull();
    expect(validaCambioDeEntrega(ORDEN, { quien: "Warehouse BRO", dia: "2026-11-24", hoy: HOY })).toBeNull();
  });
  it("sin cambios no se guarda; el mismo chofer escrito de otra forma no es un cambio", () => {
    expect(validaCambioDeEntrega(ORDEN, { quien: "  ", dia: "2026-11-25", hoy: HOY })).toBe("sin-cambios");
    expect(validaCambioDeEntrega(ORDEN, { quien: " max ", dia: "2026-11-25", hoy: HOY })).toBe("sin-cambios");
  });
  it("el día existe y no es después de hoy; el nombre, hasta 80 caracteres", () => {
    expect(validaCambioDeEntrega(ORDEN, { quien: "", dia: "", hoy: HOY })).toBe("dia-no-valido");
    expect(validaCambioDeEntrega(ORDEN, { quien: "", dia: "2026-02-31", hoy: HOY })).toBe("dia-no-valido");
    expect(validaCambioDeEntrega(ORDEN, { quien: "", dia: "2026-11-26", hoy: HOY })).toBe("dia-futuro");
    expect(validaCambioDeEntrega(ORDEN, { quien: "x".repeat(LARGO_MAX_QUIEN + 1), dia: HOY, hoy: HOY })).toBe("quien-largo");
    expect(validaCambioDeEntrega(ORDEN, { quien: "x".repeat(LARGO_MAX_QUIEN), dia: HOY, hoy: HOY })).toBeNull();
  });
});

describe("parcheDeCambioDeEntrega", () => {
  it("solo el día: quita la hora registrada (es de otro día) y no toca al chofer ni la etapa", () => {
    expect(parcheDeCambioDeEntrega(ORDEN, { quien: "", dia: "2026-11-24", conRecogida: true }))
      .toEqual({ delivery_date: "2026-11-24", pod_delivered_at: null, route_seq: null, load_no: null, pickup_seq: null });
  });
  it("solo quién: el día y la hora se quedan", () => {
    expect(parcheDeCambioDeEntrega(ORDEN, { quien: " Warehouse BRO ", dia: "2026-11-25", conRecogida: false }))
      .toEqual({ assigned_driver: "Warehouse BRO", route_seq: null, load_no: null });
  });
  it("sin hora registrada no manda la hora", () => {
    expect(parcheDeCambioDeEntrega(SIN_HORA, { quien: "", dia: "2026-11-24", conRecogida: false }))
      .toEqual({ delivery_date: "2026-11-24", route_seq: null, load_no: null });
  });
  it("si la hora ya es del día elegido, se queda", () => {
    const o = { ...ORDEN, delivery_date: "2026-11-24" };
    expect(queCambia(o, { quien: "", dia: "2026-11-25" })).toEqual({ cambiaQuien: false, cambiaDia: true, quitaHora: false });
  });
});

describe("horaRegistrada y diaDeLaOrden", () => {
  it("se leen en Texas, no en UTC", () => {
    expect(horaRegistrada(ENTREGA_TARDE)).toEqual({ dia: "2026-11-24", hora: "23:30" });
    expect(horaRegistrada(null)).toBeNull();
    expect(horaRegistrada("no es fecha")).toBeNull();
  });
  it("manda la fecha de la orden; sin ella, la de la hora", () => {
    expect(diaDeLaOrden({ delivery_date: "2026-11-20", pod_delivered_at: ENTREGA_TARDE })).toBe("2026-11-20");
    expect(diaDeLaOrden({ delivery_date: null, pod_delivered_at: ENTREGA_TARDE })).toBe("2026-11-24");
  });
});

describe("notaDeCambioDeEntrega", () => {
  it("solo el día: dice dónde estaba y la hora que se quitó", () => {
    expect(notaDeCambioDeEntrega(ORDEN, { quien: "", dia: "2026-11-24" })).toBe(
      "Delivered on 2026-11-24 by Max; it was on 2026-11-25 (recorded time 2026-11-25 12:05 removed). / Entregada el 2026-11-24 por Max; estaba en el 2026-11-25 (se quitó la hora registrada, 2026-11-25 12:05).");
  });
  it("solo quién: dice por quién no fue", () => {
    expect(notaDeCambioDeEntrega(ORDEN, { quien: "Warehouse BRO", dia: "2026-11-25" })).toBe(
      "Delivered on 2026-11-25 by Warehouse BRO, not by Max. / Entregada el 2026-11-25 por Warehouse BRO, no por Max.");
  });
});

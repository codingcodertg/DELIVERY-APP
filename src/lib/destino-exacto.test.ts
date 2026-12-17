import { describe, expect, it } from "vitest";
import { destinoSoloCiudad, esResultadoAproximado } from "./destino-exacto";

const TIENDAS = [{ name: "Edinburg", address: "1200 W University Dr, Edinburg, TX 78539" }];

describe("destinoSoloCiudad", () => {
  it("bloquea la #2270: solo ciudad y condado", () => {
    expect(destinoSoloCiudad("Edinburg, Hidalgo County, Texas")).toBe(true);
    expect(destinoSoloCiudad("Mission, TX, USA")).toBe(true);
    expect(destinoSoloCiudad("Pharr, Hidalgo County, Texas, 78577, United States")).toBe(true);
  });
  it("deja pasar una dirección con número y calle", () => {
    expect(destinoSoloCiudad("4408 Queen Palm Dr, McAllen, TX 78504")).toBe(false);
    expect(destinoSoloCiudad("4105, North Conway Avenue, Mission, Hidalgo County, Texas, 78572, United States")).toBe(false);
  });
  it("deja pasar con pin a mano, vacía, o la dirección de una tienda", () => {
    expect(destinoSoloCiudad("Edinburg, Hidalgo County, Texas", { pinManual: true })).toBe(false);
    expect(destinoSoloCiudad("")).toBe(false);
    expect(destinoSoloCiudad("Edinburg", { tiendas: TIENDAS })).toBe(false);
    expect(destinoSoloCiudad("1200 W University Dr, Edinburg, TX 78539", { tiendas: TIENDAS })).toBe(false);
  });
});

describe("esResultadoAproximado (tipos de Google)", () => {
  it("ciudad, condado o código postal → aproximado", () => {
    expect(esResultadoAproximado(["locality", "political"])).toBe(true);
    expect(esResultadoAproximado(["administrative_area_level_2", "political"])).toBe(true);
    expect(esResultadoAproximado(["postal_code"])).toBe(true);
  });
  it("calle, número o lugar → exacto; sin tipos → no se sabe", () => {
    expect(esResultadoAproximado(["street_address"])).toBe(false);
    expect(esResultadoAproximado(["premise"])).toBe(false);
    expect(esResultadoAproximado(["route"])).toBe(false);
    expect(esResultadoAproximado(["establishment", "point_of_interest"])).toBe(false);
    expect(esResultadoAproximado(undefined)).toBe(false);
  });
});

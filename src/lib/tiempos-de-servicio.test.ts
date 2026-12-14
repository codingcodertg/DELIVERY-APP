import { describe, expect, it } from "vitest";
import { ajusteDeCarga, duracionesDeLaOrden, minutosDeCarga, minutosDeDescarga } from "./tiempos-de-servicio";

describe("tiempos de servicio (GPS 4 nov–13 dic)", () => {
  it("carga: 18 + 1/pallet, mínimo 20, +8 en McAllen/Edinburg/Brownsville", () => {
    expect(minutosDeCarga(1, "Pharr")).toBe(20);
    expect(minutosDeCarga(6, "Weslaco")).toBe(24);
    expect(minutosDeCarga(6, "McAllen")).toBe(32);
    expect(minutosDeCarga(2, "Brownsville")).toBe(28);
    expect(minutosDeCarga(0, null)).toBe(20);
  });
  it("descarga: 12 + 1/pallet", () => {
    expect(minutosDeDescarga(3)).toBe(15);
    expect(minutosDeDescarga(10)).toBe(22);
  });
  it("ajuste por nombre sin importar mayúsculas ni espacios", () => {
    expect(ajusteDeCarga("Mc Allen")).toBe(8);
    expect(ajusteDeCarga("EDINBURG")).toBe(8);
    expect(ajusteDeCarga("Mission")).toBe(0);
  });
  it("sin pallets, duraciones vacías", () => {
    expect(duracionesDeLaOrden(null, "Pharr")).toEqual({ pickup_duration: "", delivery_duration: "" });
    expect(duracionesDeLaOrden(4, "Edinburg")).toEqual({ pickup_duration: "30 min", delivery_duration: "16 min" });
  });
});

import { describe, expect, it } from "vitest";
import { ahoraDelNegocio } from "@/lib/salida-de-la-medida";
import { diasHastaNavidad, temaActivo, temaPorFecha } from "@/lib/temas-del-hub";

describe("temas del hub: Navidad por fechas", () => {
  it("1 al 25 de diciembre inclusive, nada fuera", () => {
    expect(temaPorFecha("2026-11-30")).toBeNull();
    expect(temaPorFecha("2026-12-01")?.id).toBe("navidad");
    expect(temaPorFecha("2026-12-25")?.id).toBe("navidad");
    expect(temaPorFecha("2026-12-26")).toBeNull();
    expect(temaPorFecha("basura")).toBeNull();
  });
  it("cuenta regresiva: 24 el 1 de dic, 1 el 24, 0 el 25", () => {
    expect(temaActivo("2026-12-01")).toEqual({ id: "navidad", diasQueFaltan: 24 });
    expect(temaActivo("2026-12-24")?.diasQueFaltan).toBe(1);
    expect(temaActivo("2026-12-25")?.diasQueFaltan).toBe(0);
    expect(diasHastaNavidad("2026-12-26")).toBe(364);
  });
  it("el interruptor del admin manda sobre las fechas", () => {
    expect(temaActivo("2026-12-10", "off")).toBeNull();
    expect(temaActivo("2026-11-30", "on")?.id).toBe("navidad");
    expect(temaActivo("2026-12-26", "on")?.id).toBe("navidad");
    expect(temaActivo("2026-11-30", "auto")).toBeNull();
    expect(temaActivo("2026-12-26", "auto")).toBeNull();
  });
  it("las fechas son las del negocio (Chicago), no UTC", () => {
    // 1 dic 05:59Z = 30 nov 23:59 en Chicago; 06:00Z = 1 dic 00:00.
    expect(temaActivo(ahoraDelNegocio(new Date("2026-12-01T05:59:00Z")).fecha)).toBeNull();
    expect(temaActivo(ahoraDelNegocio(new Date("2026-12-01T06:00:00Z")).fecha)?.id).toBe("navidad");
    // 26 dic 05:59Z = 25 dic 23:59 en Chicago: aún Navidad; 06:00Z ya no.
    expect(temaActivo(ahoraDelNegocio(new Date("2026-12-26T05:59:00Z")).fecha)?.diasQueFaltan).toBe(0);
    expect(temaActivo(ahoraDelNegocio(new Date("2026-12-26T06:00:00Z")).fecha)).toBeNull();
  });
});

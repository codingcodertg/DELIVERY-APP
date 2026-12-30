import { describe, expect, it } from "vitest";
import { ahoraDelNegocio } from "@/lib/salida-de-la-medida";
import { anioNuevo, cuentaDelAnio, diasHastaNavidad, temaActivo, temaForzado, TEMAS, temaPorFecha, ventanaEnTexto } from "@/lib/temas-del-hub";

describe("temas del hub: Navidad por fechas", () => {
  it("1 al 25 de diciembre inclusive, nada fuera", () => {
    expect(temaPorFecha("2026-11-30")).toBeNull();
    expect(temaPorFecha("2026-12-01")?.id).toBe("navidad");
    expect(temaPorFecha("2026-12-25")?.id).toBe("navidad");
    expect(temaPorFecha("2026-12-26")?.id).toBe("ano-nuevo");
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
    expect(temaActivo("2026-12-26", "on")?.id).toBe("ano-nuevo"); // pasada Navidad, lo próximo es Año Nuevo
    expect(temaActivo("2026-11-30", "auto")).toBeNull();
    expect(temaActivo("2026-12-26", "auto")?.id).toBe("ano-nuevo");
  });
  it("las fechas son las del negocio (Chicago), no UTC", () => {
    // 1 dic 05:59Z = 30 nov 23:59 en Chicago; 06:00Z = 1 dic 00:00.
    expect(temaActivo(ahoraDelNegocio(new Date("2026-12-01T05:59:00Z")).fecha)).toBeNull();
    expect(temaActivo(ahoraDelNegocio(new Date("2026-12-01T06:00:00Z")).fecha)?.id).toBe("navidad");
    // 26 dic 05:59Z = 25 dic 23:59 en Chicago: aún Navidad; 06:00Z ya no.
    expect(temaActivo(ahoraDelNegocio(new Date("2026-12-26T05:59:00Z")).fecha)?.diasQueFaltan).toBe(0);
    expect(temaActivo(ahoraDelNegocio(new Date("2026-12-26T06:00:00Z")).fecha)?.id).toBe("ano-nuevo");
  });
});

describe("temas del hub: Año Nuevo", () => {
  it("26 de diciembre al 5 de enero inclusive, cruzando el fin de año", () => {
    for (const d of ["2027-01-06", "2027-07-04"]) expect(temaPorFecha(d)).toBeNull();
    for (const d of ["2026-12-26", "2026-12-31", "2027-01-01", "2027-01-03", "2027-01-05"]) expect(temaPorFecha(d)?.id).toBe("ano-nuevo");
  });
  it("cambia a medianoche de Texas, no de UTC", () => {
    const en = (iso: string) => temaActivo(ahoraDelNegocio(new Date(iso)).fecha);
    expect(en("2026-12-29T06:00:00Z")).toEqual({ id: "ano-nuevo", anio: 2027, diasQueFaltan: 3 });
    expect(en("2027-01-01T05:59:00Z")).toEqual({ id: "ano-nuevo", anio: 2027, diasQueFaltan: 1 });
    expect(en("2027-01-01T06:00:00Z")).toEqual({ id: "ano-nuevo", anio: 2027, diasQueFaltan: 0 });
    expect(en("2027-01-06T05:59:00Z")).toEqual({ id: "ano-nuevo", anio: 2027, diasQueFaltan: 0 });
    expect(en("2027-01-06T06:00:00Z")).toBeNull();
  });
  it("el año sale de la fecha; forzado en diciembre, es el que viene", () => {
    expect(anioNuevo("2027-01-05")).toBe(2027);
    expect(anioNuevo("2028-01-01")).toBe(2028);
    expect(temaActivo("2026-12-28", "on")).toEqual({ id: "ano-nuevo", anio: 2027, diasQueFaltan: 4 });
  });
  it("forzado: el tema de hoy, o el próximo que empieza", () => {
    expect(temaForzado("2026-12-25").id).toBe("navidad");
    expect(temaForzado("2026-12-31").id).toBe("ano-nuevo");
    expect(temaForzado("2027-01-05").id).toBe("ano-nuevo");
    expect(temaForzado("2027-01-06").id).toBe("navidad");
    expect(temaForzado("2027-07-04").id).toBe("navidad");
  });
  it("la cuenta en vivo: días, luego horas/minutos/segundos todo el 31, y el año a medianoche de Texas", () => {
    const en = (iso: string) => cuentaDelAnio(2027, Date.parse(iso));
    expect(en("2026-12-29T18:00:00Z")).toMatchObject({ enVivo: false, conBola: false, dias: 3, caida: 0 });
    expect(en("2026-12-31T05:59:00Z")).toMatchObject({ enVivo: true, conBola: false, diasDelReloj: 1, horas: 0, minutos: 1 }); // 30 dic 23:59 en Texas
    expect(en("2026-12-30T22:43:00Z")).toMatchObject({ enVivo: true, conBola: false, diasDelReloj: 1, horas: 7, minutos: 17, segundos: 0 }); // el 30 por la tarde
    expect(en("2026-12-30T05:59:00Z").enVivo).toBe(false); // 29 dic 23:59: todavía en días
    expect(en("2026-12-31T19:29:30Z")).toMatchObject({ enVivo: true, conBola: true, diasDelReloj: 0, horas: 10, minutos: 30, segundos: 30 });
    expect(en("2027-01-01T05:59:00Z").caida).toBeCloseTo(0.6);
    expect(en("2027-01-01T05:59:30Z")).toMatchObject({ horas: 0, minutos: 0, segundos: 30 });
    expect(en("2027-01-01T05:59:30Z").caida).toBeCloseTo(0.8);
    expect(en("2027-01-01T06:00:00Z")).toMatchObject({ llego: true, enVivo: false, conBola: true, dias: 0, caida: 1 });
    expect(en("2027-01-01T07:00:00Z")).toMatchObject({ llego: true, conBola: false });
  });
  it("apagado gana también en enero", () => {
    expect(temaActivo("2027-01-01", "off")).toBeNull();
  });
  it("las fechas del interruptor salen del registro", () => {
    expect(TEMAS.map((t) => ventanaEnTexto(t, "en"))).toEqual(["Dec 1–25", "Dec 26 – Jan 5"]);
    expect(TEMAS.map((t) => ventanaEnTexto(t, "es"))).toEqual(["1–25 dic", "26 dic – 5 ene"]);
  });
});

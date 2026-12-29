import { describe, expect, it } from "vitest";
import { conFormato, extrasDe, metaDelEnvio, reenviadoDe } from "./meta";
import { leeEnvio } from "./reglas";

const ID = "00000000-0000-4000-8000-000000000001", OTRO = "00000000-0000-4000-8000-0000000000AB";
const envio = (mas: Record<string, unknown> = {}) => ({ conversacion_id: ID, id: ID, cuerpo: "hola", ...mas });

describe("meta del mensaje", () => {
  it("un mensaje de siempre no lleva nada", () => {
    expect(metaDelEnvio({})).toEqual({});
    expect(metaDelEnvio({ registros: [], formato: false, reenviado_de: null })).toEqual({});
  });
  it("lleva solo lo que se conoce, clave por clave", () => {
    const orden = { t: "orden" as const, id: ID, cliente: "no se guarda" };
    expect(metaDelEnvio({ registros: [orden], formato: true, reenviado_de: OTRO })).toEqual({ registros: [{ t: "orden", id: ID }], f: 1, reenviado: { m: OTRO.toLowerCase() } });
  });
  it("un id de reenviado mal formado no se guarda", () => {
    expect(metaDelEnvio({ reenviado_de: "x" })).toEqual({});
    expect(metaDelEnvio({ reenviado_de: ID + " or 1=1" })).toEqual({});
  });
  it("al leer no se cree nada que no tenga su forma, y nunca lanza", () => {
    for (const malo of [null, undefined, 3, "f", [], { f: true }, { f: "1" }, { f: 2 }]) expect(conFormato(malo)).toBe(false);
    expect(conFormato({ f: 1 })).toBe(true);
    for (const malo of [null, {}, { reenviado: ID }, { reenviado: { m: 3 } }, { reenviado: { m: "x" } }, { reenviado: [ID] }, { reenviado: { m: ID, autor: "Fulano" }.autor }]) expect(reenviadoDe(malo)).toBeNull();
    expect(reenviadoDe({ reenviado: { m: OTRO, autor: "no se lee" } })).toBe(OTRO.toLowerCase());
  });
  it("ida y vuelta: lo guardado se vuelve a mandar igual", () => {
    const meta = metaDelEnvio({ registros: [{ t: "orden", id: ID }], formato: true, reenviado_de: OTRO });
    expect(metaDelEnvio(extrasDe(meta))).toEqual(meta);
    expect(extrasDe({})).toEqual({ registros: [], formato: false, reenviado_de: null });
  });
});

describe("la ruta de enviar y las marcas nuevas", () => {
  it("sin ellas, el envío sale exactamente como antes", () => {
    expect(leeEnvio(envio())).toEqual({ conversacion_id: ID, id: ID, cuerpo: "hola" });
    expect(leeEnvio(envio({ formato: false, reenviado_de: null }))).toEqual({ conversacion_id: ID, id: ID, cuerpo: "hola" });
  });
  it("las acepta con su forma", () => {
    expect(leeEnvio(envio({ formato: true, reenviado_de: OTRO }))).toEqual({ conversacion_id: ID, id: ID, cuerpo: "hola", formato: true, reenviado_de: OTRO.toLowerCase() });
  });
  it("con otra forma rechaza el envío entero", () => {
    expect(leeEnvio(envio({ formato: "si" }))).toBeNull();
    expect(leeEnvio(envio({ formato: 1 }))).toBeNull();
    expect(leeEnvio(envio({ reenviado_de: "x" }))).toBeNull();
    expect(leeEnvio(envio({ reenviado_de: 7 }))).toBeNull();
  });
});

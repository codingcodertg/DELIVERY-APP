import { describe, expect, it } from "vitest";
import { claveDeRuta, esSoloRegistros, fraseDe, leeRegistros, metaDeRegistros, textoVisible, TOPE_DE_REGISTROS, validaRegistros, type Registro } from "./registros";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const orden = (n: number): Registro => ({ t: "orden", id: id(n) });
const ruta = (n: number, dia = "2026-12-27"): Registro => ({ t: "ruta", chofer: id(n), dia });
const MALOS: [string, unknown][] = [
  ["nulo", null], ["un texto", "orden"], ["una lista", [id(1)]], ["de un tipo desconocido", { t: "cliente", id: id(1) }], ["sin tipo", { id: id(1) }],
  ["con un id falso", { t: "orden", id: "1234" }], ["con el id entre texto", { t: "orden", id: id(1) + " or 1=1" }], ["sin id", { t: "orden" }],
  ["ruta sin día", { t: "ruta", chofer: id(1) }], ["ruta con el nombre del chofer", { t: "ruta", chofer: "Bruno Ejemplo", dia: "2026-12-27" }],
  ...["2026-02-30", "2026-13-01", "2026-00-10", "27/12/2026", "2026-12-27T00:00:00Z", "2026-1-2", "", 20261227].map((dia): [string, unknown] => ["ruta con el día " + dia, { t: "ruta", chofer: id(1), dia }]),
];

describe("leer: tolerante", () => {
  it.each([[null], [undefined], ["x"], [7], [[]], [{}], [{ registros: null }], [{ registros: "x" }], [{ registros: { 0: orden(1) } }]])("meta %o: nada, sin lanzar", (meta) => expect(leeRegistros(meta)).toEqual([]));
  it.each(MALOS)("tira uno %s y deja los demás", (_n, malo) => expect(leeRegistros({ registros: [malo, orden(2)] })).toEqual([orden(2)]));
  it("sin repetidos, hasta el tope, sin las claves de más y con el id en minúsculas", () => {
    expect(leeRegistros({ registros: [orden(1), { ...orden(1), id: id(1).toUpperCase() }, ruta(1), ruta(1), ruta(1, "2026-12-28")] })).toEqual([orden(1), ruta(1), ruta(1, "2026-12-28")]);
    expect(leeRegistros({ registros: Array.from({ length: 9 }, (_, i) => orden(i)) })).toHaveLength(TOPE_DE_REGISTROS);
    expect(leeRegistros({ registros: [{ ...orden(1), cliente: "x" }, { ...ruta(2), nombre: "x" }], otra: 1 })).toEqual([orden(1), ruta(2)]);
    expect(leeRegistros({ registros: [{ t: "orden", id: "ABCDEF00-0000-4000-8000-000000000001" }] })).toEqual([{ t: "orden", id: "abcdef00-0000-4000-8000-000000000001" }]);
  });
  it("el 29 de febrero, solo en bisiesto", () => {
    expect(leeRegistros({ registros: [ruta(1, "2028-02-29"), ruta(1, "2026-02-29")] })).toEqual([ruta(1, "2028-02-29")]);
  });
});

describe("enviar: todo o nada", () => {
  it("sin registros, ninguno; bien formados, limpios", () => {
    expect(validaRegistros(undefined)).toEqual([]);
    expect(validaRegistros([])).toEqual([]);
    expect(validaRegistros([{ ...orden(1), factura: "x" }, ruta(2)])).toEqual([orden(1), ruta(2)]);
    expect(validaRegistros([1, 2, 3, 4, 5].map(orden))).toHaveLength(5);
  });
  it.each(MALOS)("uno %s lo rechaza todo", (_n, malo) => expect(validaRegistros([orden(2), malo])).toBeNull());
  it("nulo, que no es lista, repetido o seis: no", () => {
    for (const x of [null, "x", { 0: orden(1) }, [orden(1), orden(1)], [ruta(1), ruta(1)], [1, 2, 3, 4, 5, 6].map(orden)]) expect(validaRegistros(x)).toBeNull();
  });
});

describe("meta", () => {
  it("vacía sin registros; con ellos, solo tipo e ids", () => {
    expect(metaDeRegistros([])).toEqual({});
    const deMas = [{ ...orden(1), cliente: "x" }, { ...ruta(2), nombre: "x" }] as unknown as Registro[];
    expect(metaDeRegistros(deMas)).toEqual({ registros: [orden(1), ruta(2)] });
    expect(leeRegistros(metaDeRegistros(deMas))).toEqual([orden(1), ruta(2)]);
  });
  it("cinco rutas caben de sobra en los 2000 bytes de la base", () => {
    expect(JSON.stringify(metaDeRegistros([1, 2, 3, 4, 5].map((n) => ruta(n)))).length).toBeLessThan(1000);
  });
  it("la llave de una ruta no depende de cómo venga escrito el id", () => expect(claveDeRuta("ABC", "2026-12-27")).toBe(claveDeRuta("abc", "2026-12-27")));
});

describe("la frase de un mensaje sin texto", () => {
  it("una por lo que lleva, en los dos idiomas", () => {
    const frases = (r: Registro[]) => [fraseDe(r, "en"), fraseDe(r, "es")];
    expect(frases([orden(1)])).toEqual(["Shared an order", "Compartió una orden"]);
    expect(frases([ruta(1)])).toEqual(["Shared a route", "Compartió una ruta"]);
    for (const r of [[orden(1), orden(2)], [orden(1), ruta(1)]]) expect(frases(r)).toEqual(["Shared records from the hub", "Compartió registros del hub"]);
  });
  it("solo registros: con registros Y con una de las frases exactas", () => {
    const meta = metaDeRegistros([orden(1)]);
    for (const lang of ["en", "es"] as const) for (const r of [[orden(1)], [ruta(1)], [orden(1), ruta(1)]]) {
      const m = { cuerpo: fraseDe(r, lang), meta: metaDeRegistros(r) };
      expect([esSoloRegistros(m), textoVisible(m)]).toEqual([true, ""]);
      expect([esSoloRegistros({ ...m, meta: {} }), textoVisible({ ...m, meta: {} })]).toEqual([false, m.cuerpo]);
    }
    for (const cuerpo of ["Compartió una orden.", "compartió una orden", "Mira esto", ""]) expect(textoVisible({ cuerpo, meta })).toBe(cuerpo);
    expect(esSoloRegistros({ cuerpo: "Compartió una orden", meta: { registros: [{ t: "orden", id: "falso" }] } })).toBe(false);
  });
});

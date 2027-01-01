import { describe, expect, it } from "vitest";
import {
  anotaRecarga, cabeOtraRecarga, claseDeError, esLenta, esNuestraVersion, esperaTras, ficheroDelError, leeRecargas, siguientePaso, veredicto,
  VENTANA_DE_RECARGAS_MS, type ResultadoDeSonda, type Sondeo,
} from "./reglas";

const sondeo = (sitio: ResultadoDeSonda, cf: ResultadoDeSonda, g: ResultadoDeSonda): Sondeo => ({
  sitio: { quien: "sitio", r: sitio, ms: 1 }, internet: [{ quien: "cloudflare", r: cf, ms: 1 }, { quien: "google", r: g, ms: 1 }],
});

describe("qué está fallando", () => {
  it.each([
    ["ok", "fallo", "fallo", "bien"], // los dos proveedores bloqueados por la empresa, y el sitio contesta
    ["fallo", "fallo", "ok", "servidor"], // uno bloqueado no es «sin internet»
    ["fallo", "ok", "tiempo", "servidor"],
    ["tiempo", "ok", "ok", "servidor"],
    ["fallo", "fallo", "fallo", "sin_internet"],
    ["raro", "fallo", "fallo", "sin_internet"], // un portal de Wi-Fi contesta por nosotros
  ] as const)("sitio %s, cloudflare %s, google %s → %s", (s, c, g, v) => { expect(veredicto(sondeo(s, c, g))).toBe(v); });

  it("lenta: solo si a todas se les acabó el tiempo", () => {
    expect(esLenta(sondeo("tiempo", "tiempo", "tiempo"))).toBe(true);
    expect(esLenta(sondeo("tiempo", "fallo", "tiempo"))).toBe(false);
    expect(esLenta(sondeo("tiempo", "ok", "tiempo"))).toBe(false);
  });
  it("solo vale nuestra respuesta de /api/version", () => {
    expect(esNuestraVersion({ versions: { deliveries: "1.0.0" } })).toBe(true);
    for (const v of [null, "hola", {}, { versions: null }, { versions: {} }]) expect(esNuestraVersion(v)).toBe(false);
  });
});

describe("qué clase de error es", () => {
  const WEBPACK = "TypeError: x\n    at o (https://x/_next/static/chunks/webpack-0a1b.js:1:200)\n    at i (https://x/_next/static/chunks/12.js:1:1)";
  const NUESTRO = "TypeError: x\n    at i (https://x/_next/static/chunks/app/page-12.js:1:1)\n    at o (https://x/_next/static/chunks/webpack-0a1b.js:1:200)";
  it("un trozo que no bajó, también el de estilos", () => {
    expect(claseDeError({ name: "ChunkLoadError", message: "Loading chunk 1838 failed.\n(error: https://x/_next/static/chunks/1838.js)" })).toBe("trozo");
    expect(claseDeError({ name: "Error", message: "Loading CSS chunk 12 failed." })).toBe("trozo");
  });
  it("«reading 'call'» es del paquete solo si falló el cargador de webpack; en código nuestro es una falla de verdad", () => {
    const e = { name: "TypeError", message: "Cannot read properties of undefined (reading 'call')" };
    expect(claseDeError({ ...e, stack: WEBPACK })).toBe("paquete");
    expect(claseDeError({ ...e, stack: NUESTRO })).toBe("app");
    expect(claseDeError(e)).toBe("app");
  });
  it("un corte que llegó a la pantalla, y una falla normal", () => {
    expect(claseDeError({ name: "TypeError", message: "Failed to fetch" })).toBe("red");
    expect(claseDeError({ name: "Error", message: "Connection closed." })).toBe("red");
    expect(claseDeError({ name: "TypeError", message: "Cannot read properties of undefined (reading 'length')", stack: WEBPACK })).toBe("app");
    expect(claseDeError(null)).toBe("app");
  });
  it("el fichero: de `request` o del mensaje, y solo si es nuestro", () => {
    expect(ficheroDelError({ message: "Loading chunk 1 failed.\n(error: https://x/_next/static/chunks/1.js)" })).toBe("https://x/_next/static/chunks/1.js");
    expect(ficheroDelError({ request: "https://x/_next/static/a.js" })).toBe("https://x/_next/static/a.js");
    expect(ficheroDelError({ request: "https://otro/a.js" })).toBeNull();
    expect(ficheroDelError({ message: "x" })).toBeNull();
  });
});

describe("reintentar y recargar", () => {
  it("la espera crece y se queda en 30 s", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 99].map(esperaTras)).toEqual([3, 5, 8, 13, 20, 30, 30, 30]);
    expect(esperaTras(0)).toBe(3);
  });
  it("el freno es por falla, caduca, y hay un tope entre todas", () => {
    let h = anotaRecarga({}, "a", 1000);
    expect(cabeOtraRecarga(h, "a", "trozo")).toBe(true);
    h = anotaRecarga(h, "a", 2000);
    expect(cabeOtraRecarga(h, "a", "trozo")).toBe(false);
    expect(cabeOtraRecarga(h, "b", "paquete")).toBe(true); // otra falla no paga por la primera
    h = anotaRecarga(anotaRecarga(h, "b", 3000), "c", 3000);
    expect(cabeOtraRecarga(h, "d", "trozo")).toBe(false);
    expect(leeRecargas(JSON.stringify(h), 3000)).toEqual(h);
    expect(leeRecargas(JSON.stringify(h), 3001 + VENTANA_DE_RECARGAS_MS)).toEqual({});
    for (const malo of [null, "", "{", "7", "[]", '{"a":null}', '{"a":{"n":"x","en":1}}']) expect(leeRecargas(malo, 1)).toEqual({});
  });
  it("nunca recarga sin que el sitio haya contestado", () => {
    for (const v of ["servidor", "sin_internet"] as const) for (const clase of ["trozo", "paquete", "red", "app"] as const) {
      expect(siguientePaso({ veredicto: v, clase, huboCorte: true, cabe: true, libre: true })).toBe("espera");
    }
  });
  it("con el sitio contestando", () => {
    const b = { veredicto: "bien", clase: "trozo", huboCorte: false, cabe: true, libre: true } as const;
    expect(siguientePaso(b)).toBe("recarga");
    expect(siguientePaso({ ...b, libre: false })).toBe("recarga_al_soltar");
    expect(siguientePaso({ ...b, cabe: false })).toBe("final");
    expect(siguientePaso({ ...b, clase: "app" })).toBe("final");
    expect(siguientePaso({ ...b, clase: "app", huboCorte: true })).toBe("recarga");
  });
});

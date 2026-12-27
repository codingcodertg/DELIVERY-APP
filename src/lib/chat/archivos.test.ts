import { describe, expect, it } from "vitest";
import {
  LADO_MAXIMO_DE_FOTO, LARGO_DEL_NOMBRE_DE_ARCHIVO, extensionDe, nombreLimpio, planDeReduccion, porQueNoSeElige, porQueNoSeSube, seVeEnElMensaje, tamanoEnPalabras, tipoBase,
} from "./archivos";
import { FOTOS_QUE_SE_CONVIERTEN, TAMANO_MAXIMO_DE_ARCHIVO, TIPOS_DE_ARCHIVO, TIPOS_QUE_SE_VEN } from "./contrato";

describe("qué se puede subir", () => {
  it("cada tipo del contrato tiene su extensión, distinta y simple", () => {
    const ext = TIPOS_DE_ARCHIVO.map(extensionDe);
    for (const e of ext) expect(e).toMatch(/^[a-z0-9]{1,8}$/);
    expect(new Set(ext).size).toBe(TIPOS_DE_ARCHIVO.length);
  });
  it.each(["text/html", "image/svg+xml", "application/xhtml+xml", "application/javascript", "application/zip", "", "constructor", "toString"])("«%s» no", (tipo) => {
    expect([extensionDe(tipo), porQueNoSeSube({ tipo, tamano: 5 }), seVeEnElMensaje(tipo)]).toEqual([null, "tipo", false]);
  });
  it("una foto HEIC se puede elegir (se convierte antes), pero nunca subir así", () => {
    for (const tipo of FOTOS_QUE_SE_CONVIERTEN) expect([porQueNoSeElige({ tipo, tamano: 5 }), porQueNoSeSube({ tipo, tamano: 5 })]).toEqual([null, "tipo"]);
    for (const tipo of TIPOS_DE_ARCHIVO) expect(porQueNoSeElige({ tipo, tamano: 5 })).toBeNull();
    expect([porQueNoSeElige({ tipo: "text/html", tamano: 5 }), porQueNoSeElige({ tipo: "image/heic", tamano: 0 }), porQueNoSeElige({ tipo: "image/heic", tamano: 11 }, 10)]).toEqual(["tipo", "vacio", "tamano"]);
  });
  it("el tipo se mira sin parámetros ni mayúsculas", () => {
    expect(tipoBase(" Text/Plain; charset=utf-8")).toBe("text/plain");
    expect(porQueNoSeSube({ tipo: "text/plain;charset=utf-8", tamano: 5 })).toBeNull();
    expect(porQueNoSeSube({ tipo: "text/html;image/png", tamano: 5 })).toBe("tipo");
  });
  it("el tamaño: de 1 byte al tope, los dos incluidos", () => {
    const m = (tamano: number) => porQueNoSeSube({ tipo: "application/pdf", tamano });
    expect([m(0), m(-1), m(NaN), m(1), m(TAMANO_MAXIMO_DE_ARCHIVO), m(TAMANO_MAXIMO_DE_ARCHIVO + 1)]).toEqual(["vacio", "vacio", "vacio", null, null, "tamano"]);
  });
  it("dentro del mensaje solo se pintan las imágenes que todo navegador abre", () => {
    expect(TIPOS_DE_ARCHIVO.filter(seVeEnElMensaje)).toEqual([...TIPOS_QUE_SE_VEN]);
  });
});

describe("reducir una foto", () => {
  it.each([
    [4000, 3000, { ancho: 2000, alto: 1500, reduce: true }], [3000, 4000, { ancho: 1500, alto: 2000, reduce: true }],
    [2000, 2000, { ancho: 2000, alto: 2000, reduce: false }], [800, 600, { ancho: 800, alto: 600, reduce: false }],
    [2001, 1, { ancho: 2000, alto: 1, reduce: true }], [50000, 1, { ancho: 2000, alto: 1, reduce: true }],
  ])("%i × %i", (a, b, queda) => expect(planDeReduccion(a, b)).toEqual(queda));
  it.each([[0, 10], [10, 0], [NaN, 10], [Infinity, 10], [-5, 10]])("unas medidas que no sirven (%d × %d): null", (a, b) => expect(planDeReduccion(a, b)).toBeNull());
  it("el lado mayor es 2000", () => expect(LADO_MAXIMO_DE_FOTO).toBe(2000));
});

describe("el nombre", () => {
  const c = String.fromCharCode;
  it.each([
    ["factura mayo.pdf", "factura mayo.pdf"], ["../../etc/passwd", "passwd"], ["C:\\\\fotos\\\\piso.jpg", "piso.jpg"], ["a" + c(0) + c(10) + "b.txt", "ab.txt"],
    ["foto" + c(0x202e) + "gpj.exe", "fotogpj.exe"], ["a:b*c?.pdf", "a_b_c_.pdf"], ["  ..oculto  ", "oculto"], ["", "archivo"], ["...", "archivo"], ["carpeta/", "archivo"],
    ["año ñandú 📷.png", "año ñandú 📷.png"],
  ])("%j → %j", (de, a) => expect(nombreLimpio(de)).toBe(a));
  it("uno largo se corta por caracteres y conserva la extensión", () => {
    const n = nombreLimpio("😀".repeat(300) + ".docx");
    expect([...n].length).toBe(LARGO_DEL_NOMBRE_DE_ARCHIVO);
    expect(n.endsWith("😀.docx")).toBe(true);
    expect([...nombreLimpio("a".repeat(300))].length).toBe(LARGO_DEL_NOMBRE_DE_ARCHIVO);
  });
});

it.each([[0, "0 B"], [820, "820 B"], [1024, "1 KB"], [14_300, "14 KB"], [1024 * 1024 - 1, "1 MB"], [2.34 * 1024 * 1024, "2.3 MB"], [TAMANO_MAXIMO_DE_ARCHIVO, "25 MB"], [NaN, ""], [-1, ""]])(
  "%d bytes: «%s»", (n, texto) => expect(tamanoEnPalabras(n)).toBe(texto));

import { describe, expect, it, vi } from "vitest";
import type { FilaDeResumen, MisPreferencias } from "./contrato";
import {
  SIN_NADA, TOPE_DE_SECCIONES, armaBarra, borraLasDeOtros, claveDe, claveDeSeccion, escribe, estrena, haceEnOrden, huella, lee, llamadasDeLaSeccion, nombreDeSeccion,
  nombreParaGuardar, olvida, pliega, preparaElCambio, seccionesDe, seccionesParaElegir, type Almacen, type LoDelAparato,
} from "./secciones";

const fila = (id: string, mas: Partial<FilaDeResumen> = {}): FilaDeResumen => ({
  conversacion_id: id, tipo: "canal", privado: false, nombre: id, tema: null, es_general: false, archivado: false, miembros: null,
  avisos: "predeterminado", silenciado: false, destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: null, ultimo_en: null,
  sin_leer: 0, menciones: 0, ...mas,
});
const nombre = (f: FilaDeResumen) => f.nombre ?? f.conversacion_id;
const ids = (fs: readonly FilaDeResumen[]) => fs.map((f) => f.conversacion_id);
const arma = (filas: FilaDeResumen[], mas: Partial<Parameters<typeof armaBarra>[1]> = {}) => {
  const b = armaBarra(filas, { nombre, ...mas });
  return { sinLeer: ids(b.sinLeer), favoritos: ids(b.favoritos), secciones: b.secciones.map((s) => [s.nombre, ids(s.filas)]), canales: ids(b.canales), directos: ids(b.directos), hayDirectos: b.hayDirectos };
};
function almacen(inicial: Record<string, string> = {}) {
  const m = new Map(Object.entries(inicial));
  const a: Almacen = { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); } };
  return { a, m };
}
const lanza = () => { throw new Error("prohibido"); };
/** Lo del aparato, escrito con claves para que se lea. */
const con = (orden: string[], plegadas: string[] = []): LoDelAparato => ({ orden: orden.map(huella), plegadas: plegadas.map(huella) });
const ROTO: Almacen = { get length(): number { return lanza(); }, key: lanza, getItem: lanza, setItem: lanza, removeItem: lanza };

describe("nombres de sección", () => {
  it("se guardan como los guarda la base: sin blancos en los bordes, 60 letras, y vacío es ninguna", () => {
    expect(nombreDeSeccion("  Obras  ")).toBe("Obras");
    expect(nombreDeSeccion("   ")).toBeNull();
    expect(nombreDeSeccion(undefined)).toBeNull();
    expect(nombreDeSeccion("x".repeat(80))).toHaveLength(60);
    expect([...nombreDeSeccion("🧱".repeat(70))!]).toHaveLength(60);   // letras, no medias letras
  });
  it("mayúsculas y espacios no hacen otra sección; los acentos sí", () => {
    expect(claveDeSeccion("  Tienda   NORTE ")).toBe(claveDeSeccion("tienda norte"));
    expect(claveDeSeccion("Almacén")).not.toBe(claveDeSeccion("Almacen"));
  });
});

describe("la barra", () => {
  const FILAS = [
    fila("general", { es_general: true }), fila("ventas", { destacado: true, seccion: "Obras" }), fila("norte", { seccion: "Obras" }), fila("sur", { seccion: " obras " }), fila("zeta"),
    fila("d1", { tipo: "directo", seccion: "Clientes" }), fila("d2", { tipo: "directo", destacado: true }), fila("d3", { tipo: "directo" }), fila("viejo", { archivado: true, seccion: "Archivo" }),
  ];
  it("sin favoritos ni secciones, como siempre", () => {
    expect(arma([fila("b"), fila("a"), fila("d", { tipo: "directo" })])).toEqual({ sinLeer: [], favoritos: [], secciones: [], canales: ["a", "b"], directos: ["d"], hayDirectos: true });
  });
  it("cada conversación sale una sola vez: favorita gana a sección, y lo que está arriba no se repite abajo", () => {
    expect(arma(FILAS)).toEqual({
      sinLeer: [], favoritos: ["ventas", "d2"], secciones: [["Clientes", ["d1"]], ["Obras", ["norte", "sur"]]], canales: ["general", "zeta"], directos: ["d3"], hayDirectos: true,
    });
  });
  it("en el teléfono lo nuevo va en «Sin leer» y en ningún otro sitio; la sección que se queda sin filas no se pinta", () => {
    const filas = FILAS.map((f) => (["ventas", "d1"].includes(f.conversacion_id) ? { ...f, sin_leer: 1 } : f));
    const b = arma(filas, { noLeidosArriba: true });
    expect(b.sinLeer.sort()).toEqual(["d1", "ventas"]);
    expect(b).toMatchObject({ favoritos: ["d2"], secciones: [["Obras", ["norte", "sur"]]] });
  });
  it("plegada solo enseña la abierta y las que tienen algo nuevo", () => {
    const aparato = con([], ["obras"]);
    expect(arma(FILAS, { aparato }).secciones[1]).toEqual(["Obras", []]);
    expect(arma(FILAS, { aparato, abierta: "sur" }).secciones[1]).toEqual(["Obras", ["sur"]]);
    expect(arma(FILAS.map((f) => (f.conversacion_id === "norte" ? { ...f, sin_leer: 2 } : f)), { aparato }).secciones[1]).toEqual(["Obras", ["norte"]]);
  });
  it("el orden es el del aparato, y las que no conoce van detrás por nombre", () => {
    const filas = ["Beta", "Alfa", "Gama"].map((s) => fila(s, { seccion: s }));
    expect(seccionesDe(filas).map((s) => s.nombre)).toEqual(["Alfa", "Beta", "Gama"]);
    expect(seccionesDe(filas, con(["no-esta", "gama"])).map((s) => s.nombre)).toEqual(["Gama", "Alfa", "Beta"]);
  });
  it("con el nombre escrito de varias formas sale la más usada; una fila sin el campo no rompe nada", () => {
    expect(seccionesDe([fila("a", { seccion: "OBRAS" }), fila("b", { seccion: "Obras" }), fila("c", { seccion: "Obras" })])).toEqual([{ clave: "obras", nombre: "Obras" }]);
    expect(arma([fila("a", { seccion: undefined })]).canales).toEqual(["a"]);
  });
  it("para elegir, las que se ven: no la que solo tiene conversaciones archivadas", () => {
    expect(seccionesParaElegir(FILAS, SIN_NADA).map((s) => s.nombre)).toEqual(["Clientes", "Obras"]);
  });
});

describe("cambiar el nombre y quitar", () => {
  const FILAS = [fila("a", { seccion: "Obras" }), fila("b", { seccion: "obras", destacado: true }), fila("c", { seccion: "Obras", archivado: true }), fila("d", { seccion: "Clientes" }), fila("e")];
  it("va una llamada por conversación de la sección, también favoritas y archivadas, y ninguna de más", () => {
    expect(llamadasDeLaSeccion(FILAS, "obras", "Proyectos")).toEqual(["a", "b", "c"].map((c) => ({ c, cambios: { seccion: "Proyectos" } })));
    expect(llamadasDeLaSeccion(FILAS, "obras", "Obras").map((x) => x.c)).toEqual(["b"]);
    expect(llamadasDeLaSeccion(FILAS, "obras", null).map((x) => x.cambios)).toEqual([{ seccion: null }, { seccion: null }, { seccion: null }]);
    expect(llamadasDeLaSeccion(FILAS, "", null)).toEqual([]);
  });
  it("el nombre de otra que ya existe toma su forma; en la misma manda lo que se escribe", () => {
    const hay = seccionesDe(FILAS);
    expect(nombreParaGuardar(" CLIENTES ", hay, "obras")).toBe("Clientes");
    expect(nombreParaGuardar("OBRAS", hay, "obras")).toBe("OBRAS");
    expect(nombreParaGuardar("  ", hay)).toBeNull();
  });
  it("salen una después de otra", async () => {
    let dentro = 0, tope = 0;
    const orden: string[] = [];
    const guarda = async (c: string) => { tope = Math.max(tope, ++dentro); await new Promise((r) => setTimeout(r, 1)); orden.push(c); dentro--; };
    expect(await haceEnOrden(llamadasDeLaSeccion(FILAS, "obras", "X"), guarda)).toEqual({ bien: true, hechas: 3 });
    expect([tope, orden]).toEqual([1, ["a", "b", "c"]]);
  });
  it("si falla la segunda, la tercera no sale; al reintentar van solo las que faltan", async () => {
    let filas = FILAS, falla = true;
    const guarda = vi.fn(async (c: string, x: MisPreferencias) => {
      if (c === "b" && falla) throw new Error("sin red");
      filas = filas.map((f) => (f.conversacion_id === c ? { ...f, seccion: x.seccion ?? null } : f));
    });
    expect(await haceEnOrden(llamadasDeLaSeccion(filas, "obras", "Nueva"), guarda)).toMatchObject({ bien: false, hechas: 1 });
    expect(guarda.mock.calls.map((x) => x[0])).toEqual(["a", "b"]);
    expect(seccionesDe(filas).map((s) => s.nombre)).toEqual(["Clientes", "Nueva", "Obras"]);
    falla = false; guarda.mockClear();
    expect(await haceEnOrden(llamadasDeLaSeccion(filas, "obras", "Nueva"), guarda)).toEqual({ bien: true, hechas: 2 });
    expect(guarda.mock.calls.map((x) => x[0])).toEqual(["b", "c"]);
    expect(seccionesDe(filas).map((s) => s.nombre)).toEqual(["Clientes", "Nueva"]);
  });
  it("la renombrada se queda en su sitio y plegada como estaba; al juntarla con otra, la otra no se mueve", () => {
    const g = con(["a", "b", "c"], ["b"]);
    const medias = preparaElCambio(g, ["a", "b", "c"], "b", "n");
    expect(medias).toEqual(con(["a", "n", "b", "c"], ["b", "n"]));
    expect(olvida(medias, "b")).toEqual(con(["a", "n", "c"], ["n"]));
    expect(olvida(preparaElCambio(g, ["a", "b", "c"], "b", "c"), "b")).toEqual(con(["a", "c"]));
    expect(preparaElCambio(g, ["a", "b", "c"], "b", "b")).toBe(g);
  });
});

describe("lo que recuerda el aparato", () => {
  it("lo guardado vuelve; una nueva va al final y abierta, y se olvida lo de las que ya no están", () => {
    const { a } = almacen();
    let g = pliega(estrena(SIN_NADA, ["b", "a"], "n"), "a", true);
    expect(escribe(a, "yo", g)).toBe(true);
    expect(lee(a, "yo")).toEqual(con(["b", "a", "n"], ["a"]));
    g = estrena(con(["b", "a", "n"], ["a", "z", "x"]), ["b", "a"], "z");
    expect(g).toEqual(con(["b", "a", "z"], ["a"]));
    expect(pliega(g, "a", false).plegadas).toEqual([]);
  });
  it("solo se lee lo propio, y al entrar una persona se borra lo de las demás y nada más", () => {
    const suyo = JSON.stringify({ v: 2, ...con(["obras"]) });
    const { a, m } = almacen({ [claveDe("yo")]: suyo, [claveDe("otra")]: suyo, "ifloor-chat:secciones:v1:yo": "x", "ifloor-chat:escrito:v1:otra": "y", tema: "oscuro" });
    expect(lee(a, "nadie")).toEqual(SIN_NADA);
    borraLasDeOtros(a, "yo");
    expect([...m.keys()]).toEqual([claveDe("yo"), "ifloor-chat:escrito:v1:otra", "tema"]);
  });
  it.each(["{", "null", "7", "[]", '{"v":1,"orden":["obras"],"plegadas":["obras"]}', '{"v":2,"orden":"a","plegadas":{}}', " ".repeat(200_001)])("con basura (%#) es como si no hubiera nada", (x) => {
    expect(lee(almacen({ [claveDe("yo")]: x }).a, "yo")).toEqual({ orden: [], plegadas: [] });
  });
  it("en el almacén no queda escrito ningún nombre, ni al renombrar ni al plegar", () => {
    const { a, m } = almacen();
    const filas = [fila("a", { seccion: "Tienda Norte" }), fila("b", { seccion: "Almacén" })];
    let g = estrena(SIN_NADA, seccionesDe(filas).map((s) => s.clave), "obras");
    g = preparaElCambio(pliega(g, "tienda norte", true), ["almacén", "tienda norte", "obras"], "tienda norte", "proyectos");
    escribe(a, "yo", g);
    expect([...m.values()].join()).not.toMatch(/tienda|norte|almac|obras|proyectos/i);
    expect(lee(a, "yo")).toEqual(g);
    expect(armaBarra(filas, { nombre, aparato: lee(a, "yo") }).secciones.map((s) => [s.nombre, s.plegada])).toEqual([["Almacén", false], ["Tienda Norte", true]]);
  });
  it("la huella es siempre la misma, corta, y distingue nombres parecidos", () => {
    expect(huella("")).toBe((0x811c9dc5).toString(36));
    expect(huella("obras")).toBe(huella(claveDeSeccion("  OBRAS ")));
    const muchas = Array.from({ length: 2000 }, (_, i) => huella("sección " + i));
    expect(new Set(muchas).size).toBe(2000);
    for (const h of [...muchas, huella("🧱".repeat(60))]) expect(h).toMatch(/^[0-9a-z]{1,7}$/);
  });
  it("de una lista solo se queda lo que tiene forma de clave, sin repetir y con tope", () => {
    const orden = ["a", 3, null, "A", " b", "", "a", "tienda norte", "almacén", "x".repeat(8), "c"];
    expect(lee(almacen({ [claveDe("yo")]: JSON.stringify({ v: 2, orden, plegadas: ["c"] }) }).a, "yo")).toEqual({ orden: ["a", "c"], plegadas: ["c"] });
    const muchas = Array.from({ length: 500 }, (_, i) => "s" + i);
    expect(lee(almacen({ [claveDe("yo")]: JSON.stringify({ v: 2, orden: muchas }) }).a, "yo").orden).toHaveLength(TOPE_DE_SECCIONES);
  });
  it.each([["roto", ROTO], ["que no hay", null]])("con el almacén %s nada lanza", (_q, a) => {
    expect(lee(a, "yo")).toEqual(SIN_NADA);
    expect(escribe(a, "yo", { orden: ["a"], plegadas: [] })).toBe(false);
    expect(() => borraLasDeOtros(a, "yo")).not.toThrow();
  });
});

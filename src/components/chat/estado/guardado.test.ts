import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LARGO_MAXIMO_DE_MENSAJE } from "@/lib/chat/contrato";
import { borraLoDeOtros, claveDe, creaGuardado, escribe, lee, olvidaTodo, PREFIJO, TAMANO_MAXIMO, TOPE_DE_BORRADORES, TOPE_DE_FALLIDOS, type Almacen, type LoGuardado, type PendienteGuardado } from "./guardado";
import type { Pendiente } from "./reductor";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const YO = id(1), OTRA = id(2), CONV = id(10), RAIZ = id(20), CARLA = id(3), BRUNO = id(4);
const ahora = "2026-12-27T18:00:00.000Z";

const almacenDePrueba = (inicial: Record<string, string> = {}) => {
  const m = new Map(Object.entries(inicial));
  let veces = 0;
  return {
    get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { veces++; m.set(k, v); }, removeItem: (k: string) => { m.delete(k); },
    claves: () => [...m.keys()], veces: () => veces,
  };
};
const seRompe = (): never => { throw new Error("no se puede"); };
const ROTO: Almacen = { get length() { return seRompe(); }, key: seRompe, getItem: seRompe, setItem: seRompe, removeItem: seRompe };

const fallido = (n: number, mas: Partial<PendienteGuardado> = {}): PendienteGuardado => ({ id: id(n), conversacion_id: CONV, cuerpo: "hola " + n, menciones: [], creado_en: ahora, codigo: null, ...mas });
const saliendo = (n: number, mas: Partial<Pendiente> = {}): Pendiente => ({ ...fallido(n), estado: "enviando", ...mas });
const con = (borradores: [string, { texto: string; elegidas: { id: string; nombre: string }[] }][], fallidos: PendienteGuardado[] = []): LoGuardado => ({ borradores: new Map(borradores), fallidos });
const crudo = (x: unknown) => almacenDePrueba({ [claveDe(YO)]: JSON.stringify(x) });

describe("ida y vuelta", () => {
  it("los borradores (conversación e hilo) y los que no salieron vuelven como estaban", () => {
    const a = almacenDePrueba();
    const adjuntos = [{ ruta: CONV + "/" + id(30) + ".pdf", nombre: "lista.pdf", tipo: "application/pdf", tamano: 12 }];
    const registros = [{ t: "orden" as const, id: id(40) }];
    const g = con([[CONV, { texto: "a medias ", elegidas: [] }], ["h:" + RAIZ, { texto: "en el hilo", elegidas: [] }]],
      [fallido(50, { menciones: [CARLA], codigo: "sin-permiso" }), fallido(51, { hilo_de: RAIZ, tambien_al_canal: true, adjuntos, registros })]);
    expect(escribe(a, YO, g)).toBe(true);
    expect(lee(a, YO)).toEqual(g);
  });
  it("sin nada que guardar no queda ni la clave; un borrador en blanco no es nada", () => {
    const a = almacenDePrueba();
    escribe(a, YO, con([[CONV, { texto: "x", elegidas: [] }]]));
    expect(a.claves()).toEqual([claveDe(YO)]);
    escribe(a, YO, con([[CONV, { texto: " \n", elegidas: [] }]]));
    expect(a.claves()).toEqual([]);
  });
});

describe("de quién es", () => {
  it("otra persona no lo lee; al entrar ella, lo ajeno se borra y lo suyo y lo de la app se quedan", () => {
    const a = almacenDePrueba({ "otra-cosa": "1" });
    escribe(a, YO, con([[CONV, { texto: "mío", elegidas: [] }]]));
    expect(lee(a, OTRA)).toEqual({ borradores: new Map(), fallidos: [] });
    escribe(a, OTRA, con([[CONV, { texto: "suyo", elegidas: [] }]]));
    a.setItem(PREFIJO + "v0:" + OTRA, "de una versión anterior");
    borraLoDeOtros(a, OTRA);
    expect(a.claves()).toEqual(["otra-cosa", claveDe(OTRA)]);
    expect(lee(a, OTRA).borradores.get(CONV)!.texto).toBe("suyo");
  });
  it("olvidaTodo borra lo de todos y nada más", () => {
    const a = almacenDePrueba({ "otra-cosa": "1" });
    for (const x of [YO, OTRA, CARLA]) escribe(a, x, con([[CONV, { texto: "x", elegidas: [] }]]));
    olvidaTodo(a);
    expect(a.claves()).toEqual(["otra-cosa"]);
  });
});

describe("lo que no cuadra se tira", () => {
  it("JSON roto, otra versión, otra forma o demasiado grande: nada", () => {
    for (const x of ["{", "null", "[]", '"x"', '{"v":2,"borradores":{},"fallidos":[]}', '{"v":1,"borradores":7,"fallidos":"no"}', " ".repeat(TAMANO_MAXIMO + 1)]) {
      expect(lee(almacenDePrueba({ [claveDe(YO)]: x }), YO)).toEqual({ borradores: new Map(), fallidos: [] });
    }
  });
  it("uno malo no se lleva a los buenos", () => {
    const g = lee(crudo({ v: 1,
      borradores: { [CONV]: { texto: "vale", elegidas: "no", otro: 1 }, "no-es-un-id": { texto: "x", elegidas: [] }, "h:null": { texto: "x", elegidas: [] }, [OTRA]: { texto: 7 }, [RAIZ]: null, [CARLA]: { texto: "x".repeat(LARGO_MAXIMO_DE_MENSAJE * 4 + 1), elegidas: [] } },
      fallidos: [null, fallido(50), { ...fallido(51), id: "x" }, { ...fallido(52), conversacion_id: 3 }, { ...fallido(53), cuerpo: "" }, { ...fallido(54), cuerpo: "x".repeat(LARGO_MAXIMO_DE_MENSAJE + 1) },
        { ...fallido(55), creado_en: "ayer" }, { ...fallido(56), menciones: ["todos"] }, { ...fallido(57), hilo_de: "raro" }, { ...fallido(58), registros: [{ t: "factura", id: id(1) }] },
        { ...fallido(59), adjuntos: [{ ruta: "../otra/cosa.pdf", nombre: "x", tipo: "application/pdf", tamano: 1 }] }, { ...fallido(60), codigo: "inventado" }] }), YO);
    expect([...g.borradores]).toEqual([[CONV, { texto: "vale", elegidas: [] }]]);
    expect(g.fallidos).toEqual([fallido(50), fallido(60)]);
  });
  it("un borrador que se pasa del largo de un mensaje no se pierde: el cuadro dice cuánto quitar", () => {
    const a = almacenDePrueba(), texto = "x".repeat(LARGO_MAXIMO_DE_MENSAJE + 5);
    escribe(a, YO, con([[CONV, { texto, elegidas: [] }]]));
    expect(lee(a, YO).borradores.get(CONV)!.texto).toBe(texto);
  });
});

describe("menciones y registros", () => {
  const carla = { id: CARLA, nombre: "Carla Muestra" }, bruno = { id: BRUNO, nombre: "Bruno Ejemplo" };
  it("la mención que sigue escrita vuelve; la que ya no cuadra se va y el texto se queda", () => {
    const de = (texto: string, elegidas: unknown) => lee(crudo({ v: 1, borradores: { [CONV]: { texto, elegidas } }, fallidos: [] }), YO).borradores.get(CONV);
    expect(de("@Carla Muestra mira", [carla, bruno])).toEqual({ texto: "@Carla Muestra mira", elegidas: [carla] });
    expect(de("@Carla Mues mira", [carla])).toEqual({ texto: "@Carla Mues mira", elegidas: [] });
    expect(de("@Carla Muestra mira", [{ id: "x", nombre: "Carla Muestra" }, { id: CARLA }])).toEqual({ texto: "@Carla Muestra mira", elegidas: [] });
  });
  it("de un registro solo quedan el tipo y los ids: ni la etiqueta ni nada que venga con él", () => {
    const a = almacenDePrueba(), g = creaGuardado(a, YO);
    const registros = [{ t: "orden" as const, id: id(40), etiqueta: "Orden SECRETA-1", cliente: "Cliente Inventado" }, { t: "ruta" as const, chofer: BRUNO, dia: "2026-12-28" }];
    g.borrador(CONV, { texto: "", elegidas: [], registros });
    g.vacia();
    expect(a.getItem(claveDe(YO))).not.toMatch(/SECRETA|Inventado|etiqueta/);
    expect(g.lee().borradores.get(CONV)!.registros).toEqual([{ t: "orden", id: id(40) }, { t: "ruta", chofer: BRUNO, dia: "2026-12-28" }]);
  });
  it("con registros que no valen se queda el texto", () => {
    expect(lee(crudo({ v: 1, borradores: { [CONV]: { texto: "mira", elegidas: [], registros: [{ t: "orden", id: "x" }] } }, fallidos: [] }), YO).borradores.get(CONV)).toEqual({ texto: "mira", elegidas: [] });
  });
});

describe("los topes", () => {
  it("se quedan los últimos", () => {
    const a = almacenDePrueba();
    escribe(a, YO, con(Array.from({ length: TOPE_DE_BORRADORES + 3 }, (_, i) => [id(100 + i), { texto: "b" + i, elegidas: [] }]),
      Array.from({ length: TOPE_DE_FALLIDOS + 3 }, (_, i) => fallido(200 + i, { creado_en: new Date(Date.parse(ahora) + i * 1000).toISOString() })).reverse()));
    const g = lee(a, YO);
    expect([g.borradores.size, g.borradores.has(id(102)), g.borradores.has(id(103))]).toEqual([TOPE_DE_BORRADORES, false, true]);
    expect([g.fallidos.length, g.fallidos[0].id, g.fallidos.at(-1)!.id]).toEqual([TOPE_DE_FALLIDOS, id(203), id(200 + TOPE_DE_FALLIDOS + 2)]);
  });
  it("lo que se escribe siempre se puede volver a leer, por mucho que haya; los que no salieron van primero", () => {
    const a = almacenDePrueba(), largo = "x".repeat(LARGO_MAXIMO_DE_MENSAJE * 4);
    escribe(a, YO, con(Array.from({ length: 50 }, (_, i) => [id(100 + i), { texto: largo, elegidas: [] }]), [fallido(50)]));
    expect(a.getItem(claveDe(YO))!.length).toBeLessThanOrEqual(TAMANO_MAXIMO);
    const g = lee(a, YO);
    expect(g.fallidos).toEqual([fallido(50)]);
    expect([g.borradores.size > 10, g.borradores.has(id(149)), g.borradores.has(id(100))]).toEqual([true, true, false]);
  });
});

describe("mientras se escribe", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const b = (texto: string) => ({ texto, elegidas: [] });

  it("se guarda con un pequeño retraso aunque se siga tecleando; al vaciarse, se quita ya", () => {
    const a = almacenDePrueba(), g = creaGuardado(a, YO, 400);
    for (const x of ["h", "ho", "hol"]) { g.borrador(CONV, b(x)); vi.advanceTimersByTime(150); }
    expect([a.veces(), g.lee().borradores.get(CONV)!.texto]).toEqual([1, "hol"]);
    g.borrador(CONV, b(""));
    expect(a.claves()).toEqual([]);
  });
  it("al recargarse la página o cerrarse el chat sale lo pendiente, y después ya no se escribe nada", () => {
    const a = almacenDePrueba(), g = creaGuardado(a, YO, 400);
    g.borrador(CONV, b("a medias")); g.vacia();
    expect(g.lee().borradores.get(CONV)!.texto).toBe("a medias");
    g.borrador(CONV, b("a medias y más")); g.para();
    expect(g.lee().borradores.get(CONV)!.texto).toBe("a medias y más");
    olvidaTodo(a);
    g.borrador(CONV, b("tarde")); g.fallidos([saliendo(50)]); g.quita(id(50)); vi.runAllTimers();
    expect(a.claves()).toEqual([]);
    g.sigue(); g.borrador(CONV, b("otra vez")); vi.runAllTimers();
    expect(g.lee().borradores.size).toBe(1);
  });
  it("un mensaje se guarda en cuanto se manda y se quita al confirmarse; sin cambios no se escribe", () => {
    const a = almacenDePrueba(), g = creaGuardado(a, YO, 400), p = saliendo(50);
    g.borrador("h:" + RAIZ, b("otro"));
    g.fallidos([p]);
    expect([g.lee().fallidos, g.lee().borradores.size]).toEqual([[fallido(50)], 1]);
    const antes = a.veces();
    g.fallidos([p]);
    expect(a.veces()).toBe(antes);
    g.fallidos([]);
    expect([g.lee().fallidos, g.lee().borradores.size]).toEqual([[], 1]);
  });
  it("un envío que termina con el chat ya cerrado se quita, y lo demás se queda", () => {
    const a = almacenDePrueba(), g = creaGuardado(a, YO, 400);
    g.borrador(CONV, b("a medias")); g.fallidos([saliendo(50), saliendo(51)]); g.para();
    const otro = creaGuardado(a, YO, 400);
    g.quita(id(50));
    otro.borrador(RAIZ, b("ya en el chat nuevo")); otro.vacia();
    expect([otro.lee().fallidos.map((p) => p.id), otro.lee().borradores.size]).toEqual([[id(51)], 2]);
  });
  it("sin almacén, o con uno que lanza a todo, nada lanza y nada vuelve", () => {
    for (const a of [null, ROTO]) {
      const g = creaGuardado(a, YO, 400);
      expect(() => { g.borrador(CONV, b("x")); vi.runAllTimers(); g.fallidos([saliendo(50)]); g.quita(id(50)); g.para(); borraLoDeOtros(a, YO); olvidaTodo(a); }).not.toThrow();
      expect(g.lee()).toEqual({ borradores: new Map(), fallidos: [] });
    }
  });
  it("lleno: se queda lo de antes y se guarda con el siguiente cambio que quepa", () => {
    const a = almacenDePrueba(), pon = a.setItem, g = creaGuardado(a, YO, 400);
    g.borrador(CONV, b("uno")); vi.runAllTimers();
    a.setItem = seRompe;
    g.borrador(RAIZ, b("dos")); vi.runAllTimers();
    expect(g.lee().borradores.size).toBe(1);
    a.setItem = pon;
    g.borrador(CONV, b("uno y medio")); vi.runAllTimers();
    expect([...g.lee().borradores.values()].map((x) => x.texto)).toEqual(["dos", "uno y medio"]);
  });
});

import { describe, expect, it, vi } from "vitest";
import { ErrorDeChat, type Envio, type FilaDeResumen, type Mensaje } from "./contrato";
import { metaDelEnvio } from "./meta";
import { creaOrigenes, creaReenvio, destinos, enviosDe, sePuedeReenviar, vieneDe, type Origen } from "./reenviar";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const msj = (n: number, mas: Partial<Mensaje> = {}): Mensaje => ({
  id: id(n), seq: n, conversacion_id: "c", autor_id: "ana", autor_nombre: "Ana Prueba", cuerpo: "El plano está listo", hilo_de: null, tambien_al_canal: false,
  menciones: [], mencion_masiva: null, tipo: "normal", meta: {}, creado_en: "2026-12-26T18:00:00Z", editado_en: null, borrado_en: null, ...mas,
});
const fila = (c: string, mas: Partial<FilaDeResumen> = {}): FilaDeResumen => ({
  conversacion_id: c, tipo: "canal", privado: false, nombre: c, tema: null, es_general: false, archivado: false, miembros: null, avisos: "predeterminado", silenciado: false,
  destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: null, ultimo_en: null, sin_leer: 0, menciones: 0, ...mas,
});
const orden = (n: number) => ({ t: "orden" as const, id: id(n) });
const de = (n: number) => metaDelEnvio({ reenviado_de: id(n) });
const leido = (m: Mensaje): Origen => ({ es: "original", m });
const pasa = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

describe("de dónde viene", () => {
  it("falsificación: apuntar a un mensaje ajeno que sí puedo leer y escribir otra cosa no pone su nombre", () => {
    expect(vieneDe(msj(9, { autor_nombre: "Beto Muestra", cuerpo: "Regalen el material", meta: de(1) }), leido(msj(1)))).toBeNull();
  });
  it("falsificación con la frase fija de «solo fichas»: con otra orden tampoco", () => {
    const original = msj(1, { cuerpo: "Compartió una orden", meta: metaDelEnvio({ registros: [orden(50)] }) });
    const copia = (n: number) => msj(9, { cuerpo: "Compartió una orden", meta: metaDelEnvio({ registros: [orden(n)], reenviado_de: id(1) }) });
    expect(vieneDe(copia(51), leido(original))).toBeNull();
    expect(vieneDe(copia(50), leido(original))?.autor_nombre).toBe("Ana Prueba");
  });
  it("apuntar a un mensaje de solo archivos, a sí mismo o a uno de sistema no pone nombre", () => {
    expect(vieneDe(msj(9, { cuerpo: "", meta: de(1) }), leido(msj(1, { cuerpo: "" })))).toBeNull();
    const mismo = msj(9, { meta: de(9) });
    expect(vieneDe(mismo, leido(mismo))).toBeNull();
    expect(vieneDe(msj(9, { meta: de(1) }), leido(msj(1, { tipo: "sistema" })))).toBeNull();
  });
  it("falsificación: el mismo texto con archivos añadidos tampoco", () => {
    expect(vieneDe(msj(9, { meta: de(1) }), leido(msj(1)), true)).toBeNull();
  });
  it("un nombre metido en meta no se usa nunca", () => {
    const copia = msj(9, { meta: { reenviado: { m: id(1), autor_nombre: "Nombre Falso", autor: "Nombre Falso" } } });
    expect(vieneDe(copia, { es: "no" })).toBeNull();
    expect(vieneDe(copia, leido(msj(1)))).toEqual({ id: id(1), conversacion_id: "c", autor_nombre: "Ana Prueba" });
  });
  it("se dice solo si se pudo leer y dice lo mismo, sin contar los blancos de los lados", () => {
    const copia = msj(9, { cuerpo: "  El plano está listo\n", meta: de(1) });
    expect(vieneDe(copia, leido(msj(1)))).toEqual({ id: id(1), conversacion_id: "c", autor_nombre: "Ana Prueba" });
    expect(vieneDe(copia, { es: "leyendo" })).toBeNull();
    expect(vieneDe(copia, { es: "no" })).toBeNull();   // no lo puedo leer, o ya no existe
    expect(vieneDe(copia, leido(msj(1, { cuerpo: "El plano cambió", editado_en: "2026-12-27T10:00:00Z" })))).toBeNull();
    expect(vieneDe(msj(9), leido(msj(1)))).toBeNull();   // no es reenviado
    expect(vieneDe(copia, leido(msj(2)))).toBeNull();   // otro original
  });
});

describe("la libreta de orígenes", () => {
  function monta(aLaVez?: number) {
    const pedidos: { id: string; da: (m: Mensaje | null) => void; falla: () => void }[] = [];
    const l = creaOrigenes((x) => new Promise((da, no) => { pedidos.push({ id: x, da, falla: () => no(new Error("red")) }); }), aLaVez);
    return { l, pedidos };
  }
  it("cada id se lee una vez: también si contestó que no, y también si falló", async () => {
    const { l, pedidos } = monta(), oye = vi.fn();
    l.oye(oye);
    for (const n of [1, 2, 3, 1, 2]) l.apunta(id(n));
    expect(pedidos.map((p) => p.id)).toEqual([id(1), id(2), id(3)]);
    expect(l.mira(id(1)).es).toBe("leyendo");
    pedidos[0].da(msj(1)); pedidos[1].da(null); pedidos[2].falla(); await pasa();
    expect([1, 2, 3].map((n) => l.mira(id(n)).es)).toEqual(["original", "no", "no"]);
    expect(oye).toHaveBeenCalledTimes(3);
    for (const n of [1, 2, 3]) l.apunta(id(n));
    await pasa();
    expect(pedidos).toHaveLength(3);
    expect(l.mira(id(1))).toBe(l.mira(id(1)));   // la misma foto: si no, React no pararía de pintar
  });
  it("pocas a la vez: la siguiente sale cuando vuelve una", async () => {
    const { l, pedidos } = monta(2);
    for (const n of [1, 2, 3, 4]) l.apunta(id(n));
    expect(pedidos).toHaveLength(2);
    pedidos[1].da(null); await pasa();
    expect(pedidos.map((p) => p.id)).toEqual([id(1), id(2), id(3)]);
    pedidos[0].falla(); pedidos[2].da(null); await pasa();
    expect(pedidos).toHaveLength(4);
  });
});

describe("qué se puede reenviar y a dónde", () => {
  it("con texto sí, también el de un bot; de sistema, borrado o solo con archivos, no", () => {
    expect([msj(1), msj(1, { tipo: "bot" })].map(sePuedeReenviar)).toEqual([true, true]);
    // De iFloor: un aviso de órdenes sí (frase y fichas); un resumen no, porque sus números viven en meta y la copia llevaría solo el saludo.
    const deIFloor = (bot: unknown) => msj(1, { tipo: "bot", autor_id: null, meta: { bot } });
    expect([deIFloor({ aviso: "rechazada", n: 2 }), deIFloor({ aviso: "manana", cuentas: {} }), deIFloor({ aviso: "cierre", cuentas: {} })].map(sePuedeReenviar)).toEqual([true, false, false]);
    // «meta.bot» en un mensaje de una persona no dice nada.
    expect(sePuedeReenviar(msj(1, { meta: { bot: { aviso: "manana" } } }))).toBe(true);
    expect([msj(1, { tipo: "sistema" }), msj(1, { borrado_en: "2026-12-27T00:00:00Z" }), msj(1, { cuerpo: " \n" })].map(sePuedeReenviar)).toEqual([false, false, false]);
  });
  it("lo más reciente arriba, sin archivadas ni las que no me dejan escribir; buscando, por nombre y sin acentos", () => {
    const filas = [fila("ventas", { ultimo_seq: 3 }), fila("almacén", { ultimo_seq: 8 }), fila("viejas-ventas", { ultimo_seq: 9, archivado: true }), fila("anuncios", { ultimo_seq: 7 }),
      fila("d", { tipo: "directo", nombre: "Beto Muestra", ultimo_seq: 5 })];
    const a = { filas, yo: "yo", nombre: (f: FilaDeResumen) => f.nombre ?? "", puedo: (f: FilaDeResumen) => f.nombre !== "anuncios" };
    const busca = (q: string) => destinos(q, a).map((f) => f.conversacion_id);
    expect(busca("")).toEqual(["almacén", "d", "ventas"]);
    expect(busca("almacen")).toEqual(["almacén"]);
    expect(busca("muestra")).toEqual(["d"]);
    expect(busca("ventas")).toEqual(["ventas"]);
    expect(busca("anuncios")).toEqual([]);
    expect(filas[0].conversacion_id).toBe("ventas");   // no desordena el resumen
  });
});

describe("los envíos", () => {
  const ids = { nota: id(100), copia: id(101) };
  it("sin nota sale solo la copia: mismo texto y fichas, sin menciones, y con formato solo si lo tenía", () => {
    const m = msj(1, { cuerpo: "@Beto Muestra *mira* esto", menciones: ["beto"], meta: metaDelEnvio({ registros: [orden(50)], formato: true }) });
    expect(enviosDe(m, { destino: "d", nota: "  ", ids })).toEqual([
      { conversacion_id: "d", id: ids.copia, cuerpo: m.cuerpo, menciones: [], reenviado_de: id(1), registros: [orden(50)], formato: true },
    ]);
    expect(enviosDe(msj(1, { tipo: "bot" }), { destino: "d", nota: "", ids })).toEqual([{ conversacion_id: "d", id: ids.copia, cuerpo: "El plano está listo", menciones: [], reenviado_de: id(1) }]);
  });
  it("con nota, primero la copia y después la nota; y reenviar un reenviado apunta al primero", () => {
    const [copia, nota] = enviosDe(msj(9, { meta: de(1) }), { destino: "d", nota: " Para ti ", ids });
    expect(nota).toEqual({ conversacion_id: "d", id: ids.nota, cuerpo: "Para ti", menciones: [], formato: true });
    expect([copia.id, copia.reenviado_de]).toEqual([ids.copia, id(1)]);
  });

  const envios = enviosDe(msj(1), { destino: "d", nota: "Para ti", ids });
  /** Contesta con lo que se le diga, en orden; undefined es que sí. */
  const con = (...respuestas: (Error | undefined)[]) => { const salidos: string[] = []; return { salidos, enviar: async (e: Envio) => { salidos.push(e.id); const x = respuestas.shift(); if (x) throw x; } }; };
  it("falla la nota: la copia ya salió y no se repite; la nota conserva su id y ya no se puede cambiar nada", async () => {
    const f = con(undefined, new ErrorDeChat("muy-seguido")), r = creaReenvio(envios, f.enviar);
    await expect(r.manda()).rejects.toMatchObject({ codigo: "muy-seguido" });
    expect([r.sePuedeCambiar(), r.salio(ids.copia), r.salio(ids.nota)]).toEqual([false, true, false]);
    await r.manda();
    expect(f.salidos).toEqual([ids.copia, ids.nota, ids.nota]);
  });
  it("sin conexión pudo guardarse: no se puede cambiar el destino, y sigue así aunque luego la base diga que no", async () => {
    const f = con(new ErrorDeChat("sin-conexion"), new ErrorDeChat("sin-permiso")), r = creaReenvio(envios, f.enviar);
    await expect(r.manda()).rejects.toThrow();
    expect(r.sePuedeCambiar()).toBe(false);
    await expect(r.manda()).rejects.toThrow();
    expect(r.sePuedeCambiar()).toBe(false);
    await r.manda();
    expect(f.salidos).toEqual([ids.copia, ids.copia, ids.copia, ids.nota]);
  });
  it("si la base dijo que no a lo primero, no salió nada y se puede elegir otro destino", async () => {
    const r = creaReenvio(envios, con(new ErrorDeChat("sin-permiso")).enviar);
    await expect(r.manda()).rejects.toThrow();
    expect([r.sePuedeCambiar(), r.salio(ids.copia)]).toEqual([true, false]);
  });
  it("si falla la copia, la nota no llega a salir", async () => {
    const f = con(new ErrorDeChat("sin-conexion"));
    await expect(creaReenvio(envios, f.enviar).manda()).rejects.toThrow();
    expect(f.salidos).toEqual([ids.copia]);
  });
});

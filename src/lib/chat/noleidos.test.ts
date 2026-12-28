import { describe, expect, it } from "vitest";
import type { Adjunto, FilaDeResumen, Mensaje } from "./contrato";
import { MENSAJES_POR_LECTURA, aLaVista, creaNoLeidos, sinLeerDe, sinLeerEnOrden, soloEnHilos, type Entrada } from "./noleidos";

const fila = (c: string, mas: Partial<FilaDeResumen> = {}): FilaDeResumen => ({
  conversacion_id: c, tipo: "canal", privado: false, nombre: c, tema: null, es_general: false, archivado: false, miembros: null, avisos: "predeterminado", silenciado: false,
  destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: null, ultimo_en: null, sin_leer: 0, menciones: 0, ...mas,
});
const msj = (seq: number, mas: Partial<Mensaje> = {}): Mensaje => ({
  id: "m" + seq, seq, conversacion_id: "a", autor_id: "ana", autor_nombre: "Ana Prueba", cuerpo: "hola " + seq, hilo_de: null, tambien_al_canal: false,
  menciones: [], mencion_masiva: null, tipo: "normal", meta: {}, creado_en: "2026-12-26T18:00:00Z", editado_en: null, borrado_en: null, ...mas,
});
const pasa = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

describe("qué sale y en qué orden", () => {
  it("me mencionan, directos, canales y al final las silenciadas (solo si me mencionan); dentro, lo más reciente", () => {
    const filas = [
      fila("canal-viejo", { sin_leer: 1, ultimo_seq: 2 }), fila("canal-nuevo", { sin_leer: 1, ultimo_seq: 90 }), fila("callada", { sin_leer: 4, ultimo_seq: 99, silenciado: true }),
      fila("callada-me-nombra", { sin_leer: 4, menciones: 1, ultimo_seq: 98, silenciado: true }), fila("directo", { tipo: "directo", sin_leer: 1, ultimo_seq: 5 }),
      fila("grupo", { tipo: "grupo", sin_leer: 1, ultimo_seq: 6 }), fila("me-nombra", { sin_leer: 3, menciones: 1, ultimo_seq: 1 }), fila("leida", { ultimo_seq: 100 }),
      fila("archivada", { sin_leer: 3, menciones: 1, archivado: true, ultimo_seq: 100 }),
    ];
    expect(sinLeerEnOrden(filas).map((f) => f.conversacion_id)).toEqual(["me-nombra", "grupo", "directo", "canal-nuevo", "canal-viejo", "callada-me-nombra"]);
  });
  it("una mención que está solo en un hilo sale, pero se dice que está en «Hilos»", () => {
    const f = fila("a", { menciones: 1 });
    expect(sinLeerEnOrden([f])).toEqual([f]);
    expect(soloEnHilos(f)).toBe(true);
    expect(soloEnHilos(fila("a", { menciones: 1, sin_leer: 1 }))).toBe(false);
  });
});

/** Los seq de «a» a «b», incluidos. */
const tramo = (a: number, b: number): Mensaje[] => Array.from({ length: b - a + 1 }, (_, i) => msj(a + i));

describe("lo que se enseña y cuántos quedan antes", () => {
  const f = fila("a", { leido_hasta: 2, ultimo_seq: 28, sin_leer: 25 });
  const e = (mensajes: Mensaje[], mas: Partial<Entrada> = {}): Entrada => ({ mensajes, todo: false, hasta: 0, leida: [f.leido_hasta, f.ultimo_seq, f.sin_leer].join("|"), fallo: null, ...mas });
  const ve = (de: FilaDeResumen, x: Entrada, quitados?: ReadonlySet<string>) => { const v = aLaVista(de, x, "yo", quitados); return [v.antes, v.mensajes.length, v.mensajes[0]?.seq, v.mensajes.at(-1)?.seq]; };
  it("si la página llega a mi puntero se cuentan los de verdad: sin lo mío, lo borrado ni lo quitado", () => {
    const pagina = [...tramo(1, 25), msj(26, { autor_id: "yo" }), msj(27, { borrado_en: "x" }), msj(28)];
    expect(ve(f, e(pagina), new Set(["m28"]))).toEqual([3, 20, 6, 25]);
    expect(ve(f, e(tramo(20, 28), { todo: true }))).toEqual([0, 9, 20, 28]);
  });
  it("si no llega, «antes» sale del resumen", () => {
    const g = { ...f, leido_hasta: 0, ultimo_seq: 5000, sin_leer: 4000 };
    expect(ve(g, e(tramo(4971, 5000), { leida: "0|5000|4000" }))).toEqual([3980, 20, 4981, 5000]);
  });
  it("y si no cuadra, sin número: otro resumen, algo quitado, un fallo, o uno que el resumen aún no cuenta", () => {
    const g = { ...f, leido_hasta: 0, ultimo_seq: 5000, sin_leer: 4000 }, p = tramo(4971, 5000), leida = "0|5000|4000";
    expect(ve({ ...g, sin_leer: 3999 }, e(p, { leida }))[0]).toBeNull();
    expect(ve(g, e(p, { leida }), new Set(["m5000"]))[0]).toBeNull();
    expect(ve(g, e(p, { leida, fallo: "x" }))[0]).toBeNull();
    expect(ve(g, e([...p.slice(1), msj(5001)], { leida }))[0]).toBeNull();
    expect(ve({ ...g, sin_leer: 5 }, e(p, { leida: "0|5000|5" }))[0]).toBeNull();
  });
});

describe("qué se lee y qué no", () => {
  function monta(aLaVez?: number) {
    const pedidos: { c: string; opciones: unknown; da: (...ms: Mensaje[]) => Promise<void>; falla: () => Promise<void> }[] = [];
    const archivos: { ids: string[]; da: (...ids: string[]) => Promise<void> }[] = [];
    const l = creaNoLeidos({
      mensajes: (c, opciones) => new Promise((da, no) => { pedidos.push({ c, opciones, da: (...ms) => { da(ms); return pasa(); }, falla: () => { no(new Error("red")); return pasa(); } }); }),
      adjuntos: (ids) => new Promise((da) => { archivos.push({ ids, da: (...con) => { da(con.map((mensaje_id) => ({ mensaje_id }) as Adjunto)); return pasa(); } }); }),
    }, "yo", aLaVez);
    const veo = (filas: FilaDeResumen[], cuantas = 15, conArchivos = false) => l.alDia(filas, { cuantas, archivos: conArchivos });
    const ve = (f: FilaDeResumen) => { const v = aLaVista(f, l.mira().entradas.get(f.conversacion_id)!, "yo"); return { antes: v.antes, seqs: v.mensajes.map((m) => m.seq) }; };
    return { l, pedidos, archivos, veo, ve, dice: () => pedidos.map((p) => p.c).join(" ") };
  }
  const A = fila("a", { leido_hasta: 3, ultimo_seq: 5, sin_leer: 2 }), B = fila("b", { leido_hasta: 1, ultimo_seq: 2, sin_leer: 1 });
  /** Miles sin leer: la página no llega a mi puntero. */
  const G = fila("a", { leido_hasta: 0, ultimo_seq: 5000, sin_leer: 5000 });

  it("con 5.000 sin leer es UNA lectura de 30, y el mismo resumen otra vez no pide nada", async () => {
    const m = monta();
    m.veo([G]);
    await m.pedidos[0].da(...tramo(4971, 5000));
    m.veo([{ ...G }]);
    expect(m.pedidos.map((p) => p.opciones)).toEqual([{ limite: MENSAJES_POR_LECTURA }]);
    expect(m.ve(G)).toEqual({ antes: 4980, seqs: tramo(4981, 5000).map((x) => x.seq) });
  });
  it("una por conversación con algo nuevo; ni lo leído ni lo que está solo en un hilo", async () => {
    const m = monta();
    m.veo([A, B, fila("leida", { leido_hasta: 9, ultimo_seq: 9 }), fila("hilo", { menciones: 1 })]);
    m.veo([{ ...A }, { ...B }]);   // aún de camino
    await m.pedidos[0].da(...tramo(1, 5)); await m.pedidos[1].da(...tramo(1, 2));
    m.veo([{ ...A }, { ...B }]);
    expect(m.dice()).toBe("a b");
    expect(m.ve(A)).toEqual({ antes: 0, seqs: [4, 5] });
  });
  it("llega uno: una lectura corta de esa conversación, también con miles sin leer", async () => {
    const m = monta();
    m.veo([G, B]); await m.pedidos[0].da(...tramo(4971, 5000)); await m.pedidos[1].da(...tramo(1, 2));
    const g2 = { ...G, ultimo_seq: 5001, sin_leer: 5001 };
    m.veo([g2, B]);
    expect(m.dice()).toBe("a b a");
    expect(m.ve(g2).antes).toBeNull();   // mientras viene, sin número
    await m.pedidos[2].da(...tramo(4972, 5001));
    m.veo([{ ...g2 }, B]);
    expect(m.pedidos.map((p) => p.opciones)).toEqual(Array(3).fill({ limite: MENSAJES_POR_LECTURA }));
    expect([m.ve(g2).antes, m.ve(g2).seqs.at(-1)]).toEqual([4981, 5001]);
  });
  it("llegan varios mientras se leía: al volver, una lectura más y no una por mensaje", async () => {
    const m = monta();
    m.veo([A]);
    for (const n of [6, 7, 8]) m.veo([{ ...A, ultimo_seq: n, sin_leer: n - 3 }]);
    expect(m.pedidos).toHaveLength(1);
    await m.pedidos[0].da(...tramo(1, 5));
    expect(m.pedidos).toHaveLength(2);
    await m.pedidos[1].da(...tramo(1, 8));
    expect(m.pedidos).toHaveLength(2);
  });
  it("la lectura trae uno que el resumen aún no cuenta: no se repite", async () => {
    const m = monta();
    m.veo([A]); await m.pedidos[0].da(...tramo(1, 6));
    m.veo([{ ...A, ultimo_seq: 6, sin_leer: 3 }]);
    expect(m.pedidos).toHaveLength(1);
  });
  it("marcar como leído no lee nada, y volver a no leído dentro de la página tampoco", async () => {
    const m = monta();
    m.veo([A]); await m.pedidos[0].da(...tramo(1, 5));
    m.veo([{ ...A, leido_hasta: 5, sin_leer: 0 }]);
    const a2 = { ...A, leido_hasta: 1, sin_leer: 4 };
    m.veo([a2]);
    expect(m.ve(a2).seqs).toEqual([2, 3, 4, 5]);
    expect(m.pedidos).toHaveLength(1);
  });
  it("se borró uno: se lee otra vez, UNA, aunque la cuenta siga sin salir", async () => {
    const m = monta();
    m.veo([A]); await m.pedidos[0].da(...tramo(1, 5));
    const a2 = { ...A, sin_leer: 1 };
    m.veo([a2]);
    expect(m.pedidos).toHaveLength(2);
    await m.pedidos[1].da(...tramo(1, 3), msj(5));
    expect(m.ve(a2).seqs).toEqual([5]);
    const raro = { ...A, sin_leer: 9 };
    m.veo([raro]); await m.pedidos[2].da(...tramo(1, 5));
    m.veo([{ ...raro }]);
    expect(m.pedidos).toHaveLength(3);
  });
  it("se borró uno con miles sin leer: tampoco pasa de una lectura corta", async () => {
    const m = monta();
    m.veo([G]); await m.pedidos[0].da(...tramo(4971, 5000));
    const g2 = { ...G, sin_leer: 4999 };
    m.veo([g2]); await m.pedidos[1].da(...tramo(4970, 4989), ...tramo(4991, 5000));
    m.veo([{ ...g2 }]);
    expect(m.pedidos).toHaveLength(2);
    expect(m.ve(g2).seqs).not.toContain(4990);
    expect(m.ve(g2).antes).toBe(4979);
  });
  it("lo que falla no se repite solo: con «Reintentar» o cuando esa conversación cambia", async () => {
    const m = monta();
    m.veo([A]); await m.pedidos[0].falla();
    m.veo([{ ...A }]);
    expect(m.pedidos).toHaveLength(1);
    expect(m.l.mira().entradas.get("a")).toMatchObject({ leida: null, mensajes: [] });
    m.l.reintenta("a");
    expect(m.pedidos).toHaveLength(2);
    await m.pedidos[1].da(...tramo(1, 5));
    const a2 = { ...A, ultimo_seq: 6, sin_leer: 3 };
    m.veo([a2]); await m.pedidos[2].falla();
    expect(m.ve(a2).seqs).toEqual([4, 5]);   // lo que había se queda
    m.veo([{ ...a2, ultimo_seq: 7, sin_leer: 4 }]);
    expect(m.pedidos).toHaveLength(4);
    await m.pedidos[3].da(...tramo(1, 7));
    expect(m.l.mira().entradas.get("a")!.fallo).toBeNull();
  });
  it("solo las primeras, unas pocas a la vez y en el orden en que se ven; «Cargar más» pide las que faltan", async () => {
    const m = monta(2), filas = Array.from({ length: 5 }, (_, i) => fila("c" + i, { ultimo_seq: 10 - i, sin_leer: 1 }));
    m.veo(filas, 3);
    expect(m.dice()).toBe("c0 c1");
    await m.pedidos[0].da(msj(10));
    expect(m.dice()).toBe("c0 c1 c2");
    await m.pedidos[1].da(msj(9)); await m.pedidos[2].da(msj(8));
    expect(m.pedidos).toHaveLength(3);
    m.veo(filas, 6);
    expect(m.dice()).toBe("c0 c1 c2 c3 c4");
  });
  it("si deja de ser mía no queda nada, ni lo que venía de camino; con la pantalla cerrada no se pide más", async () => {
    const m = monta(1);
    m.veo([A, B]);
    m.veo([B]);
    await m.pedidos[0].da(...tramo(1, 5));
    expect(m.l.mira().entradas.has("a")).toBe(false);
    await m.pedidos[1].da(...tramo(1, 2));
    m.veo([]);
    expect(m.l.mira().entradas.size).toBe(0);
    m.veo([A, B]);
    m.l.para();
    await m.pedidos[2].da(...tramo(1, 5));
    expect(m.pedidos).toHaveLength(3);
    m.veo([A, B]);   // React monta dos veces en desarrollo: se sigue donde iba
    expect(m.dice()).toBe("a b a b");
  });
  it("archivos: solo de los que se enseñan (20 por conversación), por tandas, una vez por mensaje, y solo si la base los tiene", async () => {
    const m = monta(), otra = fila("b", { leido_hasta: 1, ultimo_seq: 7000, sin_leer: 1 });
    m.veo([otra, G], 15, true);
    await m.pedidos[1].da(...tramo(4971, 4999), msj(5000, { cuerpo: "" }));
    expect(m.archivos).toHaveLength(0);
    await m.pedidos[0].da(msj(1), msj(7000, { conversacion_id: "b" }));
    expect(m.archivos.map((x) => x.ids)).toEqual([["m7000", ...tramo(4981, 4999).map((x) => x.id)]]);   // el 5000 no tiene texto: los lleva seguro
    await m.archivos[0].da("m4990");
    expect([...m.l.mira().conArchivos]).toEqual(["m4990"]);
    m.veo([{ ...otra }, { ...G }], 15, true);
    expect(m.archivos).toHaveLength(1);
    const sin = monta();
    sin.veo([A]); await sin.pedidos[0].da(...tramo(1, 5));
    expect(sin.archivos).toHaveLength(0);
  });
});

import { describe, expect, it } from "vitest";
import { actividadLegible, claveDeActividad, creaPaginas, filtraActividad, fraseDeActividad } from "./actividad";
import type { Actividad, Mensaje } from "./contrato";
import type { Traduce } from "./vista";

const es: Traduce = (_, x) => x, en: Traduce = (x) => x;
const una = (n: number, mas: Partial<Actividad> = {}): Actividad => ({
  clase: "mencion", mensaje_id: "m" + n, conversacion_id: "a", seq: n, de: "ana", emoji: null, creado_en: `2026-12-26T18:00:00.${String(n).padStart(6, "0")}+00:00`, mensaje: null, ...mas,
});

describe("la frase", () => {
  it("una por clase, en los dos idiomas", () => {
    const dice = (mas: Partial<Actividad>, t: Traduce) => fraseDeActividad(una(1, mas), "Ana Prueba", "#ventas", t);
    expect(dice({}, es)).toBe("Ana Prueba te mencionó en #ventas");
    expect(dice({ clase: "respuesta" }, es)).toBe("Ana Prueba respondió en un hilo que sigues, en #ventas");
    expect(dice({ clase: "reaccion", emoji: "👍" }, es)).toBe("Ana Prueba reaccionó 👍 a tu mensaje en #ventas");
    expect(dice({}, en)).toBe("Ana Prueba mentioned you in #ventas");
    expect(dice({ clase: "respuesta" }, en)).toBe("Ana Prueba replied in a thread you follow, in #ventas");
    expect(dice({ clase: "reaccion", emoji: "👍" }, en)).toBe("Ana Prueba reacted 👍 to your message in #ventas");
  });
  it("sin cuenta, «alguien que ya no está», venga el nombre que venga", () => {
    expect(fraseDeActividad(una(1, { de: null }), "Otro nombre", "#ventas", es)).toBe("Alguien que ya no está te mencionó en #ventas");
    expect(fraseDeActividad(una(1, { de: null, clase: "reaccion", emoji: "🎉" }), "", "#ventas", en)).toBe("Someone who is no longer here reacted 🎉 to your message in #ventas");
  });
});

describe("el filtro", () => {
  it("«Menciones» incluye las respuestas de hilo; el orden no cambia", () => {
    const l = [una(4, { clase: "reaccion" }), una(3, { clase: "respuesta" }), una(2), una(1, { clase: "reaccion" })];
    const ve = (f: Parameters<typeof filtraActividad>[1]) => filtraActividad(l, f).map((a) => a.seq);
    expect([ve("todo"), ve("menciones"), ve("reacciones")]).toEqual([[4, 3, 2, 1], [3, 2], [4, 1]]);
  });
});

describe("lo que ya no se puede leer", () => {
  it("se salta: sin mensaje, borrado, o quitado con la vista abierta", () => {
    const con = (n: number, borrado_en: string | null = null) => una(n, { mensaje: { id: "m" + n, cuerpo: "hola", borrado_en } as Mensaje });
    expect(actividadLegible([con(5), una(4), con(3, "2026-12-27T00:00:00Z"), con(2), con(1)], new Set(["m2"])).map((a) => a.seq)).toEqual([5, 1]);
  });
});

/** Cada lectura queda esperando a que la prueba la conteste. */
function monta(limite = 3) {
  const pedidas: { tras: Actividad | undefined; llega: (x: Actividad[]) => Promise<void>; falla: () => Promise<void> }[] = [];
  const pasa = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const p = creaPaginas<Actividad>({ clave: claveDeActividad, limite, lee: (tras) => new Promise((si, no) => {
    pedidas.push({ tras, llega: (x) => { si(x); return pasa(); }, falla: () => { no(new Error("sin red")); return pasa(); } });
  }) });
  const ve = () => { const e = p.mira(); return [e.fase, e.lista.map((a) => a.seq), e.hayMas]; };
  return { p, pedidas, ve };
}

describe("la lista por páginas", () => {
  it("abrir lee una vez aunque se llame dos; sigue con el último tal cual llegó, y acaba en la página corta", async () => {
    const { p, pedidas, ve } = monta();
    expect(ve()).toEqual(["cargando", [], false]);
    p.abre(); p.abre();
    expect(pedidas.map((x) => x.tras)).toEqual([undefined]);
    // Trae uno más que el límite: los de la misma hora no se parten.
    await pedidas[0].llega([una(9), una(8), una(7), una(6)]);
    expect(ve()).toEqual(["lista", [9, 8, 7, 6], true]);
    p.mas(); p.mas();
    expect(pedidas).toHaveLength(2);
    expect(pedidas[1].tras?.creado_en).toBe("2026-12-26T18:00:00.000006+00:00");
    expect(ve()).toEqual(["mas", [9, 8, 7, 6], true]);
    await pedidas[1].llega([una(5)]);
    expect(ve()).toEqual(["lista", [9, 8, 7, 6, 5], false]);
    p.mas();
    expect(pedidas).toHaveLength(2);
  });
  it("vacía: lista, sin nada y sin más", async () => {
    const { p, pedidas, ve } = monta();
    p.abre();
    await pedidas[0].llega([]);
    expect(ve()).toEqual(["lista", [], false]);
  });
  it("quita repetidos por clase, mensaje, persona y emoji; una página llena sin nada nuevo es el final", async () => {
    const { p, pedidas, ve } = monta();
    const r = (de: string, emoji: string) => una(7, { clase: "reaccion", de, emoji });
    p.abre();
    await pedidas[0].llega([r("ana", "👍"), r("ana", "🎉"), r("luis", "👍"), r("ana", "👍"), una(7)]);
    expect(p.mira().lista).toEqual([r("ana", "👍"), r("ana", "🎉"), r("luis", "👍"), una(7)]);
    p.mas();
    await pedidas[1].llega([una(7), r("luis", "👍"), r("ana", "🎉")]);
    expect(ve()).toEqual(["lista", [7, 7, 7, 7], false]);
  });
  it("si falla la primera se reintenta la primera; si falla otra, no se pierde lo leído y se pide desde el mismo sitio", async () => {
    const { p, pedidas, ve } = monta();
    p.abre();
    await pedidas[0].falla();
    expect(ve()).toEqual(["fallo", [], false]);
    p.reintenta();
    expect(pedidas[1].tras).toBeUndefined();
    await pedidas[1].llega([una(9), una(8), una(7)]);
    p.mas();
    await pedidas[2].falla();
    expect(ve()).toEqual(["fallo-mas", [9, 8, 7], true]);
    p.reintenta();
    expect(pedidas[3].tras).toBe(pedidas[2].tras);
    await pedidas[3].llega([una(6)]);
    expect(ve()).toEqual(["lista", [9, 8, 7, 6], false]);
    p.reintenta();
    expect(pedidas).toHaveLength(4);
  });
  it("«Actualizar» deja a la vista lo de antes, vale más que un «Cargar más» en camino, y si falla no borra nada", async () => {
    const { p, pedidas, ve } = monta();
    p.abre();
    p.actualiza();   // ya se está leyendo
    expect(pedidas).toHaveLength(1);
    await pedidas[0].llega([una(9), una(8), una(7)]);
    p.mas();
    p.actualiza();
    expect(ve()).toEqual(["cargando", [9, 8, 7], true]);
    await pedidas[1].llega([una(6), una(5), una(4)]);
    expect(ve()).toEqual(["cargando", [9, 8, 7], true]);
    await pedidas[2].falla();
    expect(ve()).toEqual(["fallo", [9, 8, 7], true]);
    p.reintenta();
    await pedidas[3].llega([una(10), una(9), una(8)]);
    expect(ve()).toEqual(["lista", [10, 9, 8], true]);
    p.mas();
    expect(pedidas[4].tras?.seq).toBe(8);
  });
  it("avisa a quien escucha, y deja de avisar a quien se va", async () => {
    const { p, pedidas } = monta();
    let n = 0;
    const calla = p.oye(() => { n++; });
    p.abre();
    await pedidas[0].llega([una(1)]);
    expect(n).toBe(2);
    calla();
    p.actualiza();
    expect(n).toBe(2);
  });
});

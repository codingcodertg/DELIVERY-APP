import { describe, expect, it } from "vitest";
import { avisoDelBot, esDelBot, fraseDelBot, masOrdenes, renglonesDelResumen, type AvisoDelBot } from "./bot";

const es = (_: string, x: string) => x, en = (x: string) => x;
const m = (meta: unknown, mas: object = {}) => ({ tipo: "bot" as const, autor_id: null, meta: meta as Record<string, unknown>, ...mas });
const cuentas = { hoy: 12, listas: 7, sin_preparar: 4, sin_chofer: 1, llegan: 3, atrasadas: 2 };
const cierre = { entregadas: 10, rechazadas: 1, cambiaron: 0, quedan: 0, siguiente: 9, siguiente_sin_preparar: 5 };

describe("los mensajes de iFloor", () => {
  it("solo es suyo el de tipo «bot» y sin autor: ni la marca de meta ni el nombre cuentan", () => {
    const meta = { bot: { aviso: "anulada", n: 1 } };
    expect(avisoDelBot(m(meta))).toEqual({ aviso: "anulada", n: 1 });
    for (const x of [{ tipo: "normal" as const }, { tipo: "normal" as const, autor_id: "u" }, { autor_id: "u" }, { tipo: "sistema" as const }]) {
      expect([esDelBot(m(meta, x)), avisoDelBot(m(meta, x))]).toEqual([false, null]);
    }
  });
  it("lo que no entiende no lo inventa: se pinta el texto que trae", () => {
    for (const x of [null, {}, { bot: 3 }, { bot: { aviso: "otro", n: 1 } }, { bot: { aviso: "anulada" } }, { bot: { aviso: "anulada", n: "2" } }, { bot: { aviso: "manana", cuentas: { hoy: 1 } } }, { bot: { aviso: "cierre" } }])
      expect(avisoDelBot(m(x)), JSON.stringify(x)).toBeNull();
  });
  it("las frases, en singular y plural, en los dos idiomas", () => {
    const dice = (aviso: string, n: number, t = es) => fraseDelBot({ aviso, n } as AvisoDelBot, t);
    expect(["rechazada", "anulada", "no_salio"].flatMap((a) => [dice(a, 1), dice(a, 4)])).toEqual(["El cliente rechazó una entrega", "Los clientes rechazaron 4 entregas", "Se anuló una orden", "Se anularon 4 órdenes",
      "Una orden no salió en su día y cambió de fecha", "4 órdenes no salieron en su día y cambiaron de fecha"]);
    expect(dice("anulada", 2, en)).toBe("2 orders were canceled");
  });
  it("el resumen lleva siempre los seis renglones, también en cero; el sábado habla del lunes", () => {
    const a = avisoDelBot(m({ bot: { aviso: "manana", cuentas } })) as Extract<AvisoDelBot, { cuentas: unknown }>;
    expect(renglonesDelResumen(a, es).map((r) => [r.texto, r.n])).toEqual([["Entregas para hoy", 12], ["Ya listas", 7], ["Sin preparar", 4], ["Sin chofer", 1], ["Llegan de otra tienda", 3], ["Atrasadas de los últimos 7 días", 2]]);
    const c = (lunes?: boolean) => renglonesDelResumen(avisoDelBot(m({ bot: { aviso: "cierre", cuentas: cierre, lunes } })) as never, es).slice(4).map((r) => r.texto);
    expect([c(), c(true)]).toEqual([["Para mañana", "De mañana, sin preparar"], ["Para el lunes", "Del lunes, sin preparar"]]);
  });
  it("las que no caben en cinco fichas se cuentan", () => {
    const cinco = Array.from({ length: 5 }, (_, i) => ({ t: "orden" as const, id: String(i) }));
    const mas = (n: number, r = cinco) => masOrdenes({ aviso: "no_salio", n }, r, es);
    expect([mas(5), mas(6), mas(9), mas(1, cinco.slice(0, 1)), masOrdenes(null, [], es)]).toEqual([null, "y 1 orden más", "y 4 órdenes más", null, null]);
  });
});

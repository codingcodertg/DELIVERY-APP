import { describe, expect, it } from "vitest";
import { deUnaEnUna } from "./useChat";

describe("deUnaEnUna: una vuelta a la vez, y ninguna petición se pierde", () => {
  it("lo pedido a media vuelta da otra vuelta", async () => {
    let vueltas = 0; let suelta = () => {};
    const pide = deUnaEnUna(async () => { vueltas++; if (vueltas === 1) await new Promise<void>((r) => { suelta = r; }); });
    const a = pide(); void pide(); suelta(); await a;
    expect(vueltas).toBe(2);
  });
  it("lo pedido en cualquier paso alrededor del final también da otra vuelta", async () => {
    for (let pasos = 0; pasos < 12; pasos++) {
      let vistos = 0, dato = 0;
      const pide = deUnaEnUna(async () => { const leido = dato; await null; vistos = leido; });
      const a = pide();
      for (let i = 0; i < pasos; i++) await null;
      dato = 1;
      await Promise.all([a, pide()]);
      for (let i = 0; i < 20; i++) await null;
      expect(vistos, `tras ${pasos} pasos`).toBe(1);
    }
  });
  it("si una vuelta falla, la siguiente petición vuelve a intentar", async () => {
    let n = 0; const pide = deUnaEnUna(async () => { n++; if (n === 1) throw new Error("x"); });
    await expect(pide()).rejects.toThrow("x"); await pide(); expect(n).toBe(2);
  });
});

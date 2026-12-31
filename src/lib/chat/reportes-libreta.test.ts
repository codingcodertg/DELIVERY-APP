import { describe, expect, it, vi } from "vitest";
import type { Reporte } from "./reportes";
import { creaLibretaDeReportes } from "./reportes-libreta";

const reporte = (version: number): Reporte => ({ id: "r", origen_id: "o", tarjeta_id: "t", version } as Reporte);
const quieto = () => new Promise((f) => setTimeout(f, 0));

describe("la libreta de reportes", () => {
  it("lo pedido a la vez va en una lectura, y lo leído no se vuelve a pedir", async () => {
    const ver = vi.fn(async () => [reporte(1)]), l = creaLibretaDeReportes(ver);
    l.pide("r"); l.pide("o"); l.pide("nada"); l.pide("r");
    expect(l.mira("r")).toBe("leyendo");
    await quieto();
    expect(ver.mock.calls).toEqual([[["r", "o", "nada"]]]);
    expect([l.mira("r"), l.mira("o"), l.mira("nada")]).toEqual([reporte(1), reporte(1), "no"]);
    l.pide("r", 1); l.pide("nada");
    await quieto();
    expect(ver).toHaveBeenCalledTimes(1);
  });
  it("con una versión más nueva se relee, y mientras se ve lo que había; una respuesta vieja no la pisa", async () => {
    let v = 1;
    const l = creaLibretaDeReportes(async () => [reporte(v)]);
    l.pide("r"); await quieto();
    v = 3; l.pide("r", 3);
    expect(l.mira("r")).toEqual(reporte(1));
    await quieto();
    expect(l.mira("r")).toEqual(reporte(3));
    v = 2; await l.relee("r");
    expect(l.mira("r")).toEqual(reporte(3));
  });
  it("un fallo se dice y se puede reintentar; no borra lo que ya se veía", async () => {
    let cae = true;
    const l = creaLibretaDeReportes(async () => { if (cae) throw new Error("red"); return [reporte(1)]; });
    l.pide("r"); await quieto();
    expect(l.mira("r")).toBe("fallo");
    cae = false; await l.relee("r");
    expect(l.mira("r")).toEqual(reporte(1));
    cae = true; await l.relee("r");
    expect(l.mira("r")).toEqual(reporte(1));
  });
});

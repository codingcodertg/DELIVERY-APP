import { describe, expect, it, vi } from "vitest";
import { envuelveTrozos, esDeNavegar, fetchQueEspera, INTENTOS_CON_SITIO, recuperaTrozo, type Fuera } from "./trozos";

const trozo = () => Object.assign(new Error("Loading chunk 7 failed.\n(error: https://x/_next/static/chunks/7.js)"), { name: "ChunkLoadError", request: "https://x/_next/static/chunks/7.js" });
const fuera = (o: Partial<Fuera> = {}): Fuera => ({ espera: vi.fn(async () => {}), refresca: vi.fn(async () => "ok" as const), pausa: vi.fn(async () => {}), ...o });

describe("un trozo que no bajó", () => {
  it("espera a que el sitio conteste, lo refresca y lo vuelve a pedir: nadie ve un error", async () => {
    const orden: string[] = [];
    const f = fuera({ espera: async () => { orden.push("espera"); }, refresca: async () => { orden.push("refresca"); return "ok"; } });
    let n = 0;
    const cargador = { e: async () => { orden.push("pide"); if (n++ === 0) throw trozo(); return "modulo"; } };
    envuelveTrozos(cargador, f);
    await expect(cargador.e()).resolves.toBe("modulo");
    expect(orden).toEqual(["pide", "espera", "refresca", "pide"]);
  });
  it("sin conexión no gasta intentos ni falla: sigue esperando", async () => {
    const f = fuera({ espera: () => new Promise<void>(() => {}) });
    const pide = vi.fn();
    const r = await Promise.race([recuperaTrozo(pide, trozo(), f).then(() => "fin", () => "error"), new Promise((s) => setTimeout(() => s("esperando"), 20))]);
    expect(r).toBe("esperando");
    expect(pide).not.toHaveBeenCalled();
  });
  it("roto de verdad: tres intentos y se deja caer", async () => {
    const pide = vi.fn(async () => { throw trozo(); });
    await expect(recuperaTrozo(pide, trozo(), fuera())).rejects.toThrow("Loading chunk 7");
    expect(pide).toHaveBeenCalledTimes(INTENTOS_CON_SITIO);
  });
  it("si ya no existe (otra versión publicada) no insiste", async () => {
    const pide = vi.fn();
    await expect(recuperaTrozo(pide, trozo(), fuera({ refresca: async () => "no_esta" }))).rejects.toThrow();
    expect(pide).not.toHaveBeenCalled();
  });
  it("una falla que no es de trozo pasa tal cual", async () => {
    await expect(recuperaTrozo(vi.fn(), new TypeError("x is not a function"), fuera())).rejects.toThrow("x is not a function");
  });
  it("no se envuelve dos veces", () => {
    const cargador: { e: () => Promise<unknown> } = { e: async () => 1 };
    envuelveTrozos(cargador, fuera());
    const una = cargador.e;
    envuelveTrozos(cargador, fuera());
    expect(cargador.e).toBe(una);
  });
});

describe("cambiar de pantalla sin red", () => {
  const RSC = { headers: { RSC: "1" } };
  const falla = () => { throw new TypeError("Failed to fetch"); };
  it("reconoce la petición de Next", () => {
    expect(esDeNavegar(RSC)).toBe(true);
    expect(esDeNavegar({ method: "POST", headers: { rsc: "1" } })).toBe(false);
    expect(esDeNavegar({})).toBe(false);
  });
  it("espera y repite en vez de fallar (si falla, Next se va de la página)", async () => {
    const ok = new Response("x");
    const original = vi.fn().mockImplementationOnce(falla).mockResolvedValue(ok);
    const avisa = vi.fn(), espera = vi.fn(async () => {});
    await expect(fetchQueEspera(original, { espera }, avisa)("/a", RSC)).resolves.toBe(ok);
    expect(espera).toHaveBeenCalledTimes(1);
    expect(avisa).not.toHaveBeenCalled();
  });
  it("un 503 se repite una vez; un 500 o un 404 pasan", async () => {
    const original = vi.fn().mockResolvedValueOnce(new Response("", { status: 503 })).mockResolvedValue(new Response("", { status: 200 }));
    expect((await fetchQueEspera(original, { espera: async () => {} }, vi.fn())("/a", RSC)).status).toBe(200);
    for (const status of [500, 404]) expect((await fetchQueEspera(async () => new Response("", { status }), { espera: async () => {} }, vi.fn())("/a", RSC)).status).toBe(status);
  });
  it("lo demás falla igual que siempre, y avisa para que se compruebe la conexión", async () => {
    const avisa = vi.fn(), espera = vi.fn();
    await expect(fetchQueEspera(vi.fn(falla), { espera }, avisa)("/api/x", { method: "POST" })).rejects.toThrow("Failed to fetch");
    expect(avisa).toHaveBeenCalledTimes(1);
    expect(espera).not.toHaveBeenCalled();
  });
  it("una petición anulada no se repite ni avisa", async () => {
    const avisa = vi.fn();
    await expect(fetchQueEspera(async () => { throw new DOMException("x", "AbortError"); }, { espera: vi.fn() }, avisa)("/a", RSC)).rejects.toThrow();
    expect(avisa).not.toHaveBeenCalled();
  });
  it("con el sitio contestando pero la página fallando siempre, se rinde", async () => {
    const original = vi.fn(falla);
    await expect(fetchQueEspera(original, { espera: async () => {} }, vi.fn())("/a", RSC)).rejects.toThrow();
    expect(original).toHaveBeenCalledTimes(INTENTOS_CON_SITIO + 1);
  });
});

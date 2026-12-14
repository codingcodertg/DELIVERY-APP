import { describe, expect, it, vi } from "vitest";
import type { TokenGuardado } from "./token";
import { ESPERA_ENTRE_PETICIONES_MS, puedePedirCamaras, puedeVerCamaras, urlDeReproduccionValida, urlDeVideoEnVivo, VIGENCIA_DE_URL_MS, type MemoriaDeVideo } from "./video";

const config = { appKey: "k", appSecret: "s", cuenta: "c", claveMd5: "m" };
const URL_OK = "https://us.tracksolidpro.com/tools/device/video/abc";

function montaje(respuestas: unknown[], token: TokenGuardado | null = { accessToken: "T", refreshToken: null, caducaEn: 10 ** 13 }) {
  let t = 1_000_000;
  const almacen = { leeToken: vi.fn(async () => token), guardaToken: vi.fn(async (x: TokenGuardado | null) => { token = x; }), reservaPeticion: vi.fn(async () => true) };
  const cuerpos: string[] = [];
  const fetch = vi.fn(async (_u: string, init: { body: string }) => { cuerpos.push(init.body); return { json: async () => respuestas.shift() }; });
  const memoria: MemoriaDeVideo = { urls: new Map(), peticiones: new Map() };
  return { deps: { config, almacen, fetch, memoria, ahora: () => t, espera: async () => {} }, avanza: (ms: number) => { t += ms; }, fetch, cuerpos, almacen };
}

describe("cámaras en vivo", () => {
  it("solo admin y manager", () => {
    expect(puedeVerCamaras("admin")).toBe(true);
    expect(puedeVerCamaras("manager")).toBe(true);
    expect(puedeVerCamaras("dispatcher")).toBe(false);
    expect(puedeVerCamaras(undefined)).toBe(false);
  });

  it("la ruta exige admin/manager Y acceso al Gestor (Entregas + route_plan)", () => {
    const con = ["deliveries"];
    expect(puedePedirCamaras({ role: "admin", permissions: null, module_access: null })).toBe(true);
    expect(puedePedirCamaras({ role: "manager", permissions: ["route_plan"], module_access: con })).toBe(true);
    // Manager sin route_plan, o sin el módulo de Entregas: no.
    expect(puedePedirCamaras({ role: "manager", permissions: [], module_access: con })).toBe(false);
    expect(puedePedirCamaras({ role: "manager", permissions: ["route_plan"], module_access: [] })).toBe(false);
    // Logística sí ve camiones, pero no las cámaras.
    expect(puedePedirCamaras({ role: "logistics", permissions: null, module_access: con })).toBe(false);
    expect(puedePedirCamaras(null)).toBe(false);
  });

  it("solo URLs https de tracksolidpro", () => {
    expect(urlDeReproduccionValida(URL_OK)).toBe(true);
    expect(urlDeReproduccionValida("http://us.tracksolidpro.com/x")).toBe(false);
    expect(urlDeReproduccionValida("https://evil.com/tracksolidpro.com")).toBe(false);
    expect(urlDeReproduccionValida(null)).toBe(false);
  });

  it("pide la URL sin audio, la guarda y la reutiliza sin volver a llamar", async () => {
    const m = montaje([{ code: 0, result: { UrlCamera: URL_OK } }]);
    expect(await urlDeVideoEnVivo(m.deps, "1", "u1")).toEqual({ estado: "ok", url: URL_OK, guardada: false });
    expect(m.cuerpos[0]).toContain("method=jimi.device.live.page.url");
    expect(m.cuerpos[0]).toContain("voice=0");
    m.avanza(5_000);
    expect(await urlDeVideoEnVivo(m.deps, "1", "u2")).toEqual({ estado: "ok", url: URL_OK, guardada: true });
    expect(m.fetch).toHaveBeenCalledTimes(1);
  });

  it("no pregunta a TrackSolid dos veces en un minuto por el mismo camión", async () => {
    const m = montaje([{ code: 1006, message: "too frequent" }, { code: 0, result: { UrlCamera: URL_OK } }]);
    expect((await urlDeVideoEnVivo(m.deps, "1", "u1")).estado).toBe("espera");
    m.avanza(10_000);
    const r = await urlDeVideoEnVivo(m.deps, "1", "u2");
    expect(r.estado).toBe("espera");
    expect(m.fetch).toHaveBeenCalledTimes(1);
    m.avanza(ESPERA_ENTRE_PETICIONES_MS);
    expect((await urlDeVideoEnVivo(m.deps, "1", "u1")).estado).toBe("ok");
  });

  it("al caducar la URL vuelve a pedirla", async () => {
    const m = montaje([{ code: 0, result: { UrlCamera: URL_OK } }, { code: 0, result: { UrlCamera: URL_OK + "2" } }]);
    await urlDeVideoEnVivo(m.deps, "1", "u1");
    m.avanza(VIGENCIA_DE_URL_MS + 1);
    expect(await urlDeVideoEnVivo(m.deps, "1", "u1")).toMatchObject({ url: URL_OK + "2", guardada: false });
  });

  it("devuelve el código y mensaje de Jimi sin llaves", async () => {
    const m = montaje([{ code: 1001, message: "no permission" }]);
    expect(await urlDeVideoEnVivo(m.deps, "1", "u1")).toEqual({ estado: "error", codigo: 1001, mensaje: "no permission" });
  });

  it("sin token ahora mismo: esperar, sin pedir uno por fuera", async () => {
    const m = montaje([], null);
    m.deps.almacen.reservaPeticion.mockResolvedValue(false);
    expect((await urlDeVideoEnVivo(m.deps, "1", "u1")).estado).toBe("espera");
    expect(m.fetch).not.toHaveBeenCalled();
  });
});

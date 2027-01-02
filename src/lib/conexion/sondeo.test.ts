import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { APP_VERSIONS } from "@/lib/app-versions";
import { NUESTRA_CABECERA, veredicto } from "./reglas";

// Ninguna petición sale: `fetch` es un doble, puesto antes de cargar el módulo.
const pide = vi.fn<typeof fetch>();
let sondea: typeof import("./sondeo").sondea, sondeaElSitio: typeof import("./sondeo").sondeaElSitio;
beforeAll(async () => {
  vi.stubGlobal("window", { fetch: pide });
  ({ sondea, sondeaElSitio } = await import("./sondeo"));
});
const sitio = async (res: Response) => { pide.mockResolvedValueOnce(res); return (await sondeaElSitio()).r; };

describe("la prueba de la conexión", () => {
  it("nuestro sitio: /api/version, o cualquier respuesta con nuestra cabecera (la tarjeta y la invitación no la tienen)", async () => {
    expect(await sitio(Response.json({ versions: APP_VERSIONS }))).toBe("ok");
    expect(await sitio(new Response("404", { status: 404, headers: { [NUESTRA_CABECERA]: "none" } }))).toBe("ok");
    expect(await sitio(new Response("", { status: 503, headers: { [NUESTRA_CABECERA]: "none" } }))).toBe("fallo");
    expect(await sitio(new Response("<html>Wi-Fi</html>"))).toBe("raro");
    expect(await sitio(new Response("", { status: 404 }))).toBe("fallo");
    expect(readFileSync("next.config.mjs", "utf8").toLowerCase()).toContain(NUESTRA_CABECERA);
  });
  it("no manda nada de nadie, y los proveedores están en el CSP", async () => {
    pide.mockReset().mockImplementation(async (u) => { if (u === "/api/version") throw new TypeError("x"); return new Response(null, { status: 204 }); });
    expect(veredicto(await sondea())).toBe("servidor");
    const csp = readFileSync("next.config.mjs", "utf8");
    for (const [u, o] of pide.mock.calls) {
      expect(o).toMatchObject({ credentials: "omit", cache: "no-store" });
      if (u === "/api/version") continue;
      expect(o).toMatchObject({ mode: "no-cors", referrerPolicy: "no-referrer" });
      expect(String(u)).not.toContain("?");
      expect(csp).toContain(new URL(String(u)).origin);
    }
    expect(pide.mock.calls).toHaveLength(3);
  });
});

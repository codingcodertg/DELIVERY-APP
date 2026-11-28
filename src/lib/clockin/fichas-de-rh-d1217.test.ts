import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { throw new Error("sin red"); } }));
import { fichasQueFaltan, saleEnLaNomina, sincronizaConRH, tiendaDeRH } from "./fichas-de-rh";

const tiendas = [{ id: "ph", name: "Pharr" }, { id: "pm", name: "Palmhurst (Mission)" }, { id: "br", name: "Brownsville" }];

describe("D-1217 · la nómina sigue a RH", () => {
  it("la tienda de RH se traduce a la del fichaje", () => {
    expect(tiendaDeRH("RDZ Pharr", tiendas)).toBe("ph");
    expect(tiendaDeRH("Pharr", tiendas)).toBe("ph");
    expect(tiendaDeRH("RDZ Mission", tiendas)).toBe("pm");
    expect(tiendaDeRH(null, tiendas)).toBeNull();
    expect(tiendaDeRH("Laredo", tiendas)).toBeNull();
  });
  it("quien se fue sale hasta la semana de su baja; sin ficha de RH manda Time Tracker", () => {
    const rh = new Map([["a", { profile_id: "a", date_left: "2026-11-09", store: null }]]);
    expect(saleEnLaNomina({ id: "a", active: true }, rh, "2026-11-06")).toBe(true);
    expect(saleEnLaNomina({ id: "a", active: true }, rh, "2026-11-13")).toBe(false);
    expect(saleEnLaNomina({ id: "x", active: false }, rh, "2026-11-13")).toBe(false);
    expect(saleEnLaNomina({ id: "x", active: true }, rh, "2026-11-13")).toBe(true);
  });
  it("faltan las fichas de empleados sin baja, con usuario y sin ficha", () => {
    const f = fichasQueFaltan([
      { profile_id: "n", date_left: null, store: "RDZ Brownsville" },
      { profile_id: "y", date_left: null, store: null },
      { profile_id: "b", date_left: "2026-10-01", store: null },
      { profile_id: null, date_left: null, store: null },
    ], new Set(["y"]), tiendas, "co");
    expect(f).toEqual([{ id: "n", company_id: "co", store_id: "br", active: true }]);
  });
  it("si no puede leer RH, la nómina sigue como antes (mapa vacío)", async () => {
    expect((await sincronizaConRH("co")).size).toBe(0);
  });
});

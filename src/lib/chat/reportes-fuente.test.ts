import { beforeEach, describe, expect, it, vi } from "vitest";

const base = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => base }));
import { fuenteDeReportes } from "./reportes-fuente";

// La web puede publicarse antes que la 476: entonces no hay canal, y eso no es un error que se le enseñe a nadie.
describe("los reportes, sin la 476", () => {
  beforeEach(() => { base.rpc.mockReset(); });
  it.each(["PGRST202", "42883"])("si la función no existe (%s), no hay canal", async (code) => {
    base.rpc.mockResolvedValue({ data: null, error: { code, message: "no existe" } });
    expect(await fuenteDeReportes().canal()).toBeNull();
  });
  it("quien no es miembro tampoco tiene canal, y un fallo de red sí se dice", async () => {
    base.rpc.mockResolvedValue({ data: null, error: null });
    expect(await fuenteDeReportes().canal()).toBeNull();
    base.rpc.mockImplementation(() => Promise.reject(new Error("red")));
    await expect(fuenteDeReportes().canal()).rejects.toMatchObject({ codigo: "sin-conexion" });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /api/gps/corte: ¿ya se apagó por hoy el GPS del chofer que pregunta?
let rol = "driver";
const corteDelChofer = vi.fn();
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => ({ ok: true, user: { id: "c1" }, supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: rol } }) }) }) }) } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/corte-del-gps-servidor", () => ({ corteDelChofer: (...a: unknown[]) => corteDelChofer(...a) }));
import { GET } from "./route";

const alas = (utc: string) => vi.setSystemTime(Date.parse(utc));
beforeEach(() => { vi.useFakeTimers(); rol = "driver"; corteDelChofer.mockReset(); });
afterEach(() => vi.useRealTimers());

describe("GET /api/gps/corte", () => {
  it("solo un chofer", async () => { rol = "sales"; alas("2026-12-16T18:00:00Z"); expect((await GET()).status).toBe(403); });
  it("de día, encendido, y desde las 7 PM, apagado: sin leer la base", async () => {
    alas("2026-12-16T18:00:00Z");
    expect(await (await GET()).json()).toEqual({ dia: "2026-12-16", apagado: false, hasta: null });
    alas("2026-12-17T01:00:00Z");
    expect(await (await GET()).json()).toEqual({ dia: "2026-12-16", apagado: true, hasta: null });
    expect(corteDelChofer).not.toHaveBeenCalled();
  });
  it("de 6 a 7: con la llegada a su tienda, apagado y desde cuándo; sin ella o si falla la base, encendido", async () => {
    alas("2026-12-17T00:30:00Z");
    const llego = Date.parse("2026-12-17T00:22:00Z");
    corteDelChofer.mockResolvedValueOnce({ hasta: llego, motivo: "tienda" });
    expect(await (await GET()).json()).toEqual({ dia: "2026-12-16", apagado: true, hasta: "2026-12-17T00:22:00.000Z" });
    corteDelChofer.mockResolvedValueOnce({ hasta: Date.parse("2026-12-17T01:00:00Z") - 1, motivo: "tope" });
    expect((await (await GET()).json()).apagado).toBe(false);
    corteDelChofer.mockRejectedValueOnce(new Error("boom"));
    expect((await (await GET()).json()).apagado).toBe(false);
  });
});

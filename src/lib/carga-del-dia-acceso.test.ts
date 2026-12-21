import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

// /api/carga-del-dia: módulo de Entregas y límite por persona, antes de tocar la base. Sin red.
const m = vi.hoisted(() => ({ auth: null as unknown, limite: { ok: true } as { ok: boolean; reset?: number }, limita: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ requireDeliveries: async () => m.auth }));
vi.mock("@/lib/rate-limit", async (o) => ({ ...(await o<typeof import("@/lib/rate-limit")>()), limita: m.limita }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: m.admin }));

import { GET } from "@/app/api/carga-del-dia/route";

const pide = () => GET(new Request("https://x/api/carga-del-dia?desde=2026-12-22&tienda=RDZ%20Pharr"));

beforeEach(() => {
  m.auth = { ok: true, user: { id: "u1" }, role: "sales" };
  m.limita.mockReset().mockImplementation(async () => m.limite);
  m.limite = { ok: true };
  m.admin.mockReset().mockReturnValue({ from: () => ({ select: () => ({ gte: () => ({ lte: async () => ({ data: [], error: null }) }) }) }) });
});

describe("/api/carga-del-dia", () => {
  it("con Entregas: contesta los días, con el límite por persona", async () => {
    const r = await pide();
    expect(r.status).toBe(200);
    expect((await r.json()).dias).toHaveLength(14);
    expect(m.limita.mock.calls[0][1]).toMatchObject({ clave: "carga-del-dia", usuario: "u1" });
  });
  it("sin Entregas o pasado el límite: no toca la base", async () => {
    m.auth = { ok: false, response: NextResponse.json({ error: "x" }, { status: 403 }) };
    expect((await pide()).status).toBe(403);
    m.auth = { ok: true, user: { id: "u1" }, role: "sales" };
    m.limite = { ok: false, reset: Math.floor(Date.now() / 1000) + 30 };
    expect((await pide()).status).toBe(429);
    expect(m.admin).not.toHaveBeenCalled();
  });
});

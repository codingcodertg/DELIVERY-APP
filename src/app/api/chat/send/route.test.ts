import { beforeEach, describe, expect, it, vi } from "vitest";

// La ruta del chat de siempre con todo lo de fuera simulado: ni base, ni push. Lo que se mira: qué contesta cuando la base
// rechaza el mensaje, y que entonces no sale ningún aviso.
const YO = "00000000-0000-0000-0000-0000000000a0", ANA = "00000000-0000-0000-0000-0000000000a1";
const g = vi.hoisted(() => ({ aviso: [] as unknown[], rol: "sales", guarda: { data: null, error: null } as { data: unknown; error: unknown }, base: [] as string[], push: 0 }));

const cliente = (quien: string) => ({
  from: (tabla: string) => {
    let op = "select";
    const q: Record<string, unknown> = {
      select: () => q, eq: () => q,
      insert: () => { op = "insert"; g.base.push(quien + " insert " + tabla); return q; },
      maybeSingle: async () => { g.base.push(quien + " select " + tabla); return { data: { id: YO, full_name: "Persona Uno", role: g.rol }, error: null }; },
      single: async () => g.guarda,
      then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: null, error: null, op }).then(ok),
    };
    return q;
  },
});
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => ({ ok: true, user: { id: YO }, supabase: cliente("sesion") }) }));
vi.mock("@/lib/rate-limit", () => ({ limita: async () => ({ ok: true }), respuesta429: () => new Response(null, { status: 429 }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => cliente("servicio") }));
vi.mock("@/lib/push-de-avisos-servidor", () => ({ enviaAPersona: async (_a: unknown, _u: string, m: { body: string; neutro?: { body: string } }) => { g.push++; g.aviso = [m.body, m.neutro?.body]; return { enviados: 1 }; } }));

import { POST } from "./route";

const manda = async () => { const r = await POST(new Request("http://x/api/chat/send", { method: "POST", body: JSON.stringify({ to: ANA, body: "hola" }) })); return [r.status, await r.json()]; };
const LECTURAS = ["sesion select profiles", "sesion select perfiles_publicos"];

describe("/api/chat/send", () => {
  beforeEach(() => { Object.assign(g, { rol: "admin", base: [], push: 0 }); vi.spyOn(console, "error").mockImplementation(() => undefined); });

  it("la base dice 42501: 403 con un texto claro, sin campana ni push ni llamadas de más", async () => {
    g.guarda = { data: null, error: { code: "42501", message: "new row violates row-level security policy" } };
    expect(await manda()).toEqual([403, { error: "Chat is closed in this session." }]);
    expect([g.base, g.push]).toEqual([[...LECTURAS, "sesion insert chat_messages"], 0]);
  });
  it.each([["otro error", { data: null, error: { code: "23514", message: "check" } }], ["ni fila ni error", { data: null, error: null }]])("%s: el 400 de siempre", async (_n, r) => {
    g.guarda = r;
    expect(await manda()).toEqual([400, { error: "Message not saved." }]);
    expect(g.push).toBe(0);
  });
  it("guardado: contesta el mensaje, con su campana y su push, como siempre", async () => {
    g.guarda = { data: { id: "m1", created_at: "2026-12-26T00:00:00Z" }, error: null };
    expect(await manda()).toEqual([200, { id: "m1", created_at: "2026-12-26T00:00:00Z", push: { sent: 1 } }]);
    // A un teléfono que pudo cambiar de manos (`REGISTRO_DE_FIAR_DESDE`) no le llega el mensaje.
    expect(g.aviso).toEqual([expect.stringContaining("hola"), "💬 New message · Mensaje nuevo"]);
    expect(g.base).toEqual([...LECTURAS, "sesion insert chat_messages", "servicio insert notifications"]);
  });
});

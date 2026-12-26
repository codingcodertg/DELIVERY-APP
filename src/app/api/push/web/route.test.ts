import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const g = vi.hoisted(() => ({ cookies: new Map<string, string>(), sesion: true, comoOtra: false, fila: null as null | Record<string, unknown>, escrito: [] as { op: string; v?: unknown; eq: unknown[] }[], envio: { ok: true, gone: false }, listo: true }));
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (k: string) => (g.cookies.has(k) ? { value: g.cookies.get(k) } : undefined),
  set: (k: string, v: string) => void g.cookies.set(k, v), delete: (k: string) => void g.cookies.delete(k) }) }));
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => g.sesion
  ? { ok: true, user: { id: "u1" }, supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { language: "es" } }) }) }) }) } }
  : { ok: false, response: new Response(null, { status: 401 }) } }));
vi.mock("@/lib/impersonation", () => ({ sesionDeEntrarComo: () => g.comoOtra }));
vi.mock("@/lib/rate-limit", () => ({ limita: async () => ({ ok: true }), respuesta429: () => new Response(null, { status: 429 }) }));
const envia = vi.hoisted(() => ({ sendToSub: vi.fn(async (_s: { endpoint: string }, _p: { body: string }) => g.envio), webListo: () => g.listo }));
vi.mock("@/lib/web-push-envio", () => envia);
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ schema: () => ({ from: (t: string) => {
  const p: { op: string; v?: unknown; eq: unknown[] } = { op: "select", eq: [] };
  const api: Record<string, unknown> = {};
  const da = () => {
    if (p.op !== "select") { g.escrito.push(p); return { data: { id: "fila-1" }, error: null }; }
    if (t === "push_subscriptions") return { data: g.fila, error: null };
    if (t === "companies") return { data: [{ id: "empresa" }], error: null };
    return { data: null, error: null };
  };
  Object.assign(api, {
    select: () => api, limit: () => api, order: () => api, in: (c: string, v: unknown) => { p.eq.push([c, v]); return api; }, eq: (c: string, v: unknown) => { p.eq.push([c, v]); return api; },
    upsert: (v: unknown) => { p.op = "upsert"; p.v = v; return api; }, update: (v: unknown) => { p.op = "update"; p.v = v; return api; }, delete: () => { p.op = "delete"; return api; },
    maybeSingle: async () => da(), then: (r: (x: unknown) => unknown) => r(da()),
  });
  return api;
} }) }) }));

import { DELETE, POST } from "@/app/api/push/web/route";
import { COOKIE_RETORNO } from "@/lib/impersonation-cookie";
import { COOKIE_ENSENANZA } from "@/lib/ensenanza-general";

const SUB = { endpoint: "https://web.push.apple.com/abc", p256dh: "B".repeat(87), auth: "a".repeat(22) };
const pide = (body: unknown, ua = "iPhone") => new Request("http://x/api/push/web", { method: "POST", headers: { "user-agent": ua }, body: JSON.stringify(body) });

beforeEach(() => { g.cookies.clear(); g.sesion = true; g.comoOtra = false; g.fila = null; g.escrito = []; g.envio = { ok: true, gone: false }; g.listo = true; envia.sendToSub.mockClear(); });

describe("POST /api/push/web", () => {
  it("la guarda a nombre de la sesión, aunque el cuerpo diga otra persona y aunque no tenga ficha de fichaje", async () => {
    expect((await POST(pide({ ...SUB, employee_id: "otra", company_id: "otra" }))).status).toBe(200);
    expect(g.escrito).toEqual([{ op: "upsert", eq: [], v: { ...SUB, employee_id: "u1", company_id: "empresa" } }]);
    expect(envia.sendToSub).not.toHaveBeenCalled();
  });
  it("pasa el dispositivo de otra persona a esta si trae sus claves; sin ellas, no", async () => {
    g.fila = { id: "f9", employee_id: "u0", p256dh: SUB.p256dh, auth: SUB.auth };
    expect((await POST(pide(SUB))).status).toBe(200);
    expect(g.escrito[0]).toMatchObject({ op: "update", v: { employee_id: "u1" }, eq: [["id", "f9"]] });
    g.escrito = [];
    g.fila = { id: "f9", employee_id: "u0", p256dh: "otra", auth: "otra" };
    expect((await POST(pide(SUB))).status).toBe(503);
    expect(g.escrito).toEqual([]);
  });
  it.each([
    ["con la cookie de retorno", () => g.cookies.set(COOKIE_RETORNO, "x"), 409],
    ["con una sesión de «entrar como» sin cookie", () => { g.comoOtra = true; }, 409],
    ["en modo enseñanza", () => g.cookies.set(COOKIE_ENSENANZA, "1"), 403],
    ["sin sesión", () => { g.sesion = false; }, 401],
    ["sin claves en el servidor", () => { g.listo = false; }, 503],
  ])("%s no guarda nada", async (_n, prepara, status) => {
    prepara();
    expect((await POST(pide(SUB))).status).toBe(status);
    expect(g.escrito).toEqual([]);
  });
  it("una dirección que no es de un servicio de push: 400", async () => {
    expect((await POST(pide({ ...SUB, endpoint: "https://evil.com/x" }))).status).toBe(400);
    expect(g.escrito).toEqual([]);
  });
  it("la prueba va solo a este dispositivo, en su idioma; caducada, se borra", async () => {
    expect((await POST(pide({ ...SUB, prueba: true }))).status).toBe(200);
    expect(envia.sendToSub).toHaveBeenCalledTimes(1);
    expect(envia.sendToSub.mock.calls[0][0].endpoint).toBe(SUB.endpoint);
    expect(envia.sendToSub.mock.calls[0][1].body).toContain("Listo");
    g.envio = { ok: false, gone: true };
    const r = await POST(pide({ ...SUB, prueba: true }));
    expect([r.status, ((await r.json()) as { caducada: boolean }).caducada]).toEqual([502, true]);
    expect(g.escrito.at(-1)?.op).toBe("delete");
  });
});

describe("DELETE /api/push/web", () => {
  it("borra solo las suyas", async () => {
    expect((await DELETE(pide({ endpoint: SUB.endpoint }))).status).toBe(200);
    expect(g.escrito[0]).toMatchObject({ op: "delete", eq: [["employee_id", "u1"], ["endpoint", [SUB.endpoint, SUB.endpoint + "#android"]]] });
  });
  it("sin decir cuál: 400", async () => expect((await DELETE(pide({}))).status).toBe(400));
  it("dentro de otra persona no borra las de ella", async () => {
    g.cookies.set(COOKIE_RETORNO, "x");
    expect((await DELETE(pide({ todos: true }))).status).toBe(409);
    expect(g.escrito).toEqual([]);
  });
});

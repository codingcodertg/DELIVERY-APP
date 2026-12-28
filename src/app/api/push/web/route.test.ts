import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const g = vi.hoisted(() => ({ cookies: new Map<string, string>(), sesion: true, comoOtra: false, fila: null as null | Record<string, unknown>, estados: ["approved"] as (string | null | Error)[], sinUso: false, borradas: [] as string[], base: 204, escrito: [] as { op: string; v?: unknown; eq: unknown[] }[], envio: { ok: true, gone: false }, listo: true }));
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (k: string) => (g.cookies.has(k) ? { value: g.cookies.get(k) } : undefined),
  set: (k: string, v: string) => void g.cookies.set(k, v), delete: (k: string) => void g.cookies.delete(k) }) }));
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => g.sesion
  ? { ok: true, user: { id: "u1" }, supabase: { rpc: async () => ({ error: g.sinUso ? { message: "x" } : null }), auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { language: "es" } }) }) }) }) } }
  : { ok: false, response: new Response(null, { status: 401 }) } }));
vi.mock("@/lib/impersonation", () => ({ sesionDeEntrarComo: () => g.comoOtra }));
vi.mock("@/lib/rate-limit", () => ({ limita: async () => ({ ok: true }), respuesta429: () => new Response(null, { status: 429 }) }));
const envia = vi.hoisted(() => ({ sendToSub: vi.fn(async (_s: { endpoint: string }, _p: { body: string }) => g.envio), webListo: () => g.listo }));
vi.mock("@/lib/web-push-envio", () => envia);
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  from: () => ({ delete: () => ({ eq: async () => ({ error: null }) }), select: () => ({ eq: () => ({ maybeSingle: async () => {
    const s = g.estados.length > 1 ? g.estados.shift()! : g.estados[0];
    return s instanceof Error ? { data: null, error: { message: "x" } } : { data: s ? { status: s } : null, error: null };
  } }) }) }),
  schema: () => ({ from: (t: string) => {
  const p: { op: string; v?: unknown; eq: unknown[] } = { op: "select", eq: [] };
  const api: Record<string, unknown> = {};
  const da = () => {
    if (p.op !== "select") { g.escrito.push(p); return { data: { id: "fila-1" }, error: null }; }
    if (t === "push_subscriptions") return { data: g.fila ? [g.fila] : [], error: null };
    if (t === "companies") return { data: [{ id: "empresa" }], error: null };
    return { data: null, error: null };
  };
  Object.assign(api, {
    select: () => api, like: (c: string, v: unknown) => { p.eq.push([c, v]); return api; }, limit: () => api, order: () => api, eq: (c: string, v: unknown) => { p.eq.push([c, v]); return api; },
    upsert: (v: unknown) => { p.op = "upsert"; p.v = v; return api; }, update: (v: unknown) => { p.op = "update"; p.v = v; return api; }, delete: () => { p.op = "delete"; return api; },
    maybeSingle: async () => da(), then: (r: (x: unknown) => unknown) => r(da()),
  });
  return api;
} }) }) }));

import { DELETE, POST } from "@/app/api/push/web/route";
import { COOKIE_DEL_DISPOSITIVO } from "@/lib/avisos-web/olvida";
import { COOKIE_RETORNO } from "@/lib/impersonation-cookie";
import { COOKIE_ENSENANZA } from "@/lib/ensenanza-general";

const SUB = { endpoint: "https://web.push.apple.com/abc", p256dh: "B".repeat(87), auth: "a".repeat(22) };
const pide = (body: unknown, mas: Record<string, string> = {}) => new Request("http://x/api/push/web", { method: "POST", headers: { "user-agent": "iPhone", cookie: "rtg_device=abcd-1234", ...mas }, body: JSON.stringify(body) });

beforeEach(() => { g.cookies.clear(); g.sesion = true; g.comoOtra = false; g.fila = null; g.escrito = []; g.envio = { ok: true, gone: false }; g.listo = true; g.estados = ["approved"]; g.sinUso = false; g.borradas = []; g.base = 204; envia.sendToSub.mockClear(); });

describe("POST /api/push/web", () => {
  it("la guarda a nombre de la sesión, aunque el cuerpo diga otra persona y aunque no tenga ficha de fichaje", async () => {
    expect((await POST(pide({ ...SUB, employee_id: "otra", company_id: "otra" }))).status).toBe(200);
    expect(g.escrito).toEqual([{ op: "upsert", eq: [], v: { ...SUB, endpoint: SUB.endpoint + "#web.abcd-1234", employee_id: "u1", company_id: "empresa" } }]);
    expect(envia.sendToSub).not.toHaveBeenCalled();
  });
  it("pasa el dispositivo de otra persona a esta si trae sus claves; sin ellas, no", async () => {
    g.fila = { id: "f9", employee_id: "u0", endpoint: SUB.endpoint + "#web", p256dh: SUB.p256dh, auth: SUB.auth };
    expect((await POST(pide(SUB))).status).toBe(200);
    expect(g.escrito[0]).toMatchObject({ op: "update", v: { employee_id: "u1" }, eq: [["id", "f9"]] });
    g.escrito = [];
    g.fila = { id: "f9", employee_id: "u0", endpoint: SUB.endpoint + "#web", p256dh: "otra", auth: "otra" };
    expect((await POST(pide(SUB))).status).toBe(503);
    expect(g.escrito).toEqual([]);
  });
  it.each([
    ["con la cookie de retorno", () => g.cookies.set(COOKIE_RETORNO, "x"), 409],
    ["con una sesión de «entrar como» sin cookie", () => { g.comoOtra = true; }, 409],
    ["en modo enseñanza", () => g.cookies.set(COOKIE_ENSENANZA, "1"), 403],
    ["sin sesión", () => { g.sesion = false; }, 401],
    ["si no se pudo leer el dispositivo", () => { g.estados = [new Error()]; }, 503],
    ["si no se pudo apuntar quién lo usa", () => { g.sinUso = true; }, 503],
    ["sin claves en el servidor", () => { g.listo = false; }, 503],
  ])("%s no guarda nada", async (_n, prepara, status) => {
    prepara();
    expect((await POST(pide(SUB))).status).toBe(status);
    expect(g.escrito).toEqual([]);
  });
  it("sin id de dispositivo: 400", async () => {
    expect((await POST(pide(SUB, { cookie: "" }))).status).toBe(400);
    expect(g.escrito).toEqual([]);
  });
  it("revocado: 403, y se borra la suscripción que ya tenía", async () => {
    g.estados = ["revoked"];
    expect((await POST(pide(SUB))).status).toBe(403);
    // La de este dispositivo, y la que presenta (una de antes no lleva id), solo con sus claves.
    expect(g.escrito).toHaveLength(2);
    expect(g.escrito).toEqual(expect.arrayContaining([{ op: "delete", eq: [["endpoint", "%#%.abcd-1234"]] },
      { op: "delete", eq: [["endpoint", SUB.endpoint + "%"], ["p256dh", SUB.p256dh], ["auth", SUB.auth]] }]));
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

it("al arrancar, si la fila ya está igual, no se escribe nada", async () => {
  g.fila = { id: "f9", company_id: "empresa", employee_id: "u1", ...SUB, endpoint: SUB.endpoint + "#web.abcd-1234" };
  expect((await POST(pide(SUB))).status).toBe(200);
  expect(g.escrito).toEqual([]);
});

describe("DELETE /api/push/web: solo la fila de la cookie, y siempre", () => {
  const ID = "11111111-2222-4333-8444-555555555555";
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://base.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-falsa");
    vi.stubGlobal("fetch", vi.fn(async (u: string, i: RequestInit) => { g.borradas.push(i.method + " " + u); return new Response(null, { status: g.base }); }));
    g.cookies.set(COOKIE_DEL_DISPOSITIVO, ID);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const SOLO_ESA = ["DELETE http://base.test/rest/v1/push_subscriptions?id=eq." + ID];

  it.each([
    ["con la sesión normal", () => {}],
    ["dentro de otra persona", () => { g.cookies.set(COOKIE_RETORNO, "x"); g.comoOtra = true; }],
    ["en modo enseñanza", () => g.cookies.set(COOKIE_ENSENANZA, "1")],
    ["con la sesión ya cerrada", () => { g.sesion = false; }],
  ])("%s", async (_n, prepara) => {
    prepara();
    expect((await DELETE(pide({ endpoint: "https://web.push.apple.com/de-otro", todos: true }))).status).toBe(200);
    expect(g.borradas).toEqual(SOLO_ESA);
    expect(g.cookies.has(COOKIE_DEL_DISPOSITIVO)).toBe(false);
  });
  it("si la base falla: 503, y la cookie se queda para reintentar", async () => {
    g.base = 500;
    expect((await DELETE(pide({}))).status).toBe(503);
    expect(g.cookies.has(COOKIE_DEL_DISPOSITIVO)).toBe(true);
  });
  it("desde otro sitio: 403 y no borra nada", async () => {
    expect((await DELETE(pide({}, { origin: "https://evil.com", host: "ifloor.work" }))).status).toBe(403);
    expect(g.borradas).toEqual([]);
  });
  it("una cookie que no es un id no llega a la base", async () => {
    g.cookies.set(COOKIE_DEL_DISPOSITIVO, "x&employee_id=neq.0");
    expect((await DELETE(pide({}))).status).toBe(200);
    expect(g.borradas).toEqual([]);
  });
});

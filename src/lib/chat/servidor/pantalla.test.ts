import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// La ruta con todo lo de fuera simulado: la base, el tope, la señal y Cloudflare. Nada sale de aquí.
const g = vi.hoisted(() => ({
  token: "", soy: true as boolean | null, admin: false, conv: { archivado_en: null, solo_admin_publica: false } as Record<string, unknown> | null,
  miembros: [] as string[], piloto: null as string[] | null, bajas: [] as string[],
  cuenta: { data: { allowed: true }, error: null } as { data: unknown; error: { code: string } | null }, cuentas: [] as Record<string, unknown>[], limites: [] as { clave: string }[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => ({
  ok: true, user: { id: "00000000-0000-0000-0000-0000000000a0" }, supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: g.token } } }) },
    rpc: async (fn: string) => ({ data: fn === "chat_es_miembro" ? g.soy : g.admin, error: null }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: g.conv, error: null }) }) }) }),
  },
}) }));
vi.mock("@/lib/rate-limit", () => ({ limita: async (_r: Request, o: { clave: string }) => { g.limites.push(o); return { ok: true }; }, respuesta429: () => new Response() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  rpc: async (_f: string, a: Record<string, unknown>) => { g.cuentas.push(a); return g.cuenta; },
  from: (tabla: string) => ({ select: () => ({
    eq: () => (tabla === "chat_ajustes" ? { maybeSingle: async () => ({ data: { activo: g.piloto === null, piloto: g.piloto ?? [] }, error: null }) } : Promise.resolve({ data: g.miembros.map((user_id) => ({ user_id })), error: null })),
    in: (_c: string, ids: string[]) => ({ is: async () => ({ data: ids.filter((x) => !g.bajas.includes(x)).map((id) => ({ id })), error: null }) }),
  }) }),
}) }));
import { POST } from "@/app/api/chat/pantalla/route";
import { apiQueNoSePractica } from "@/lib/ensenanza-general";
import { RELEVOS_AL_MES } from "./pantalla";

const id = (n: string) => "00000000-0000-0000-0000-" + n.padStart(12, "0");
const YO = id("a0"), ANA = id("a1"), LUIS = id("a2"), C = id("c1"), S = id("51"), P = id("91"), Q = id("92");
const LATIDO = { accion: "latido", c: C, s: S, p: P, d: 7 }, SENAL = { accion: "senal", c: C, s: S, para: ANA, de: P, a: Q, dato: { k: "adios" } }, RELEVO = { accion: "relevo", c: C };
const token = (m: string) => "e30." + btoa(JSON.stringify({ amr: [{ method: m, timestamp: 1 }] })) + ".firma";
const red = vi.fn(async (_u: string, _i: RequestInit) => new Response(null, { status: 202 }));
const pide = async (x: unknown) => { const r = await POST(new Request("http://x/api/chat/pantalla", { method: "POST", body: JSON.stringify(x) })); return { estado: r.status, ...(await r.json()) }; };
const emitido = () => red.mock.calls.filter(([u]) => u.includes("/realtime/")).flatMap(([, i]) => JSON.parse(String(i.body)).messages as { topic: string; event: string; private: boolean; payload: unknown }[]);

beforeEach(() => {
  Object.assign(g, { token: token("password"), soy: true, admin: false, conv: { archivado_en: null, solo_admin_publica: false }, miembros: [YO, ANA, LUIS], piloto: null, bajas: [], cuenta: { data: { allowed: true }, error: null }, cuentas: [], limites: [] });
  red.mockClear(); red.mockImplementation(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", red);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://base.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-falsa");
  vi.stubEnv("CLOUDFLARE_TURN_KEY_ID", ""); vi.stubEnv("CLOUDFLARE_TURN_API_TOKEN", ""); vi.stubEnv("PANTALLA_RELEVOS_AL_MES", "");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("quién puede", () => {
  it("el latido llega a los miembros, por su tema privado, firmado por el servidor", async () => {
    expect(await pide({ ...LATIDO, q: ANA })).toEqual({ estado: 200, ok: true, miembros: [YO, ANA, LUIS] });
    expect(emitido()).toEqual([YO, ANA, LUIS].map((u) => ({ topic: "chat:u:" + u, event: "pantalla", private: true, payload: { t: "abierta", c: C, s: S, q: YO, p: P, d: 7 } })));
  });
  it("lo que va para una persona, solo a ella", async () => {
    expect((await pide(SENAL)).estado).toBe(200);
    expect(emitido()).toEqual([{ topic: "chat:u:" + ANA, event: "pantalla", private: true, payload: { t: "para-ti", c: C, s: S, q: YO, de: P, a: Q, dato: { k: "adios" } } }]);
  });
  const no = async (x: unknown) => { expect((await pide(x)).estado).toBe(403); expect(emitido()).toEqual([]); };
  it.each(["magiclink", "otp"])("«Cambiar usuario» (%s): no", async (m) => { g.token = token(m); await no(LATIDO); await no(SENAL); await no(RELEVO); });
  it("quien no es miembro: no, tampoco un canal público que puede leer", async () => { g.soy = false; await no(LATIDO); await no(SENAL); await no(RELEVO); });
  it("fuera del ensayo: ni comparte, ni le llega, ni se le puede llamar", async () => {
    g.piloto = [ANA, LUIS]; await no(LATIDO);
    g.piloto = [YO, LUIS]; await no(SENAL);
    await pide(LATIDO); expect(emitido().map((x) => x.topic)).toEqual(["chat:u:" + YO, "chat:u:" + LUIS]);
  });
  it("a quien no es miembro o está de baja no se le manda nada", async () => { await no({ ...SENAL, para: id("ff") }); g.bajas = [ANA]; await no(SENAL); });
  it("archivada: no, pero sí se puede cerrar", async () => {
    g.conv = { archivado_en: "2026-12-01", solo_admin_publica: false }; await no(LATIDO); await no(SENAL);
    expect((await pide({ accion: "cierra", c: C, s: S })).estado).toBe(200);
  });
  it("canal de anuncios: comparte un admin; los demás miran", async () => {
    g.conv = { archivado_en: null, solo_admin_publica: true }; await no(LATIDO);
    expect((await pide(SENAL)).estado).toBe(200);
    g.admin = true; expect((await pide(LATIDO)).estado).toBe(200);
  });
  it("en modo enseñanza la corta el middleware", () => { expect(apiQueNoSePractica("POST", "/api/chat/pantalla")).toBe(true); });
  it("mal hecho: 400; y lleva tope por persona", async () => { expect((await pide({ accion: "x" })).estado).toBe(400); await pide(LATIDO); expect(g.limites).toMatchObject([{ clave: "chat-pantalla", max: 120 }]); });
});

describe("el relevo", () => {
  const con = () => { vi.stubEnv("CLOUDFLARE_TURN_KEY_ID", "llave"); vi.stubEnv("CLOUDFLARE_TURN_API_TOKEN", "secreto"); red.mockImplementation(async () => Response.json({ iceServers: [{ urls: ["turn:x"], username: "u", credential: "c" }] }, { status: 201 })); };
  it("sin variables no hay, y no se llama a nadie", async () => { expect((await pide(RELEVO)).iceServers).toBeNull(); expect(red).not.toHaveBeenCalled(); expect(g.cuentas).toEqual([]); });
  it("con ellas, un pase de 2 horas; el secreto no sale", async () => {
    con();
    const r = await pide(RELEVO);
    expect(r.iceServers).toEqual([{ urls: ["turn:x"], username: "u", credential: "c" }]);
    expect(JSON.stringify(r)).not.toContain("secreto");
    expect(JSON.parse(String(red.mock.calls[0][1].body))).toEqual({ ttl: 7200 });
    expect(g.cuentas).toEqual([{ p_bucket: "chat-pantalla-relevo", p_max: RELEVOS_AL_MES, p_window_seconds: 2_592_000 }]);
  });
  it("al tope, si no se puede contar, o con el tope a 0 o mal puesto: no hay pase", async () => {
    con();
    g.cuenta = { data: { allowed: false }, error: null }; expect((await pide(RELEVO)).iceServers).toBeNull();
    g.cuenta = { data: null, error: { code: "XX" } }; expect((await pide(RELEVO)).iceServers).toBeNull();
    g.cuenta = { data: { allowed: true }, error: null };
    for (const n of ["0", "muchos", "-1"]) { vi.stubEnv("PANTALLA_RELEVOS_AL_MES", n); expect((await pide(RELEVO)).iceServers).toBeNull(); }
    expect(red).not.toHaveBeenCalled();
  });
  it("si Cloudflare falla, no hay pase y no revienta", async () => {
    con(); red.mockImplementation(async () => new Response(null, { status: 500 })); expect(await pide(RELEVO)).toMatchObject({ estado: 200, iceServers: null });
    red.mockRejectedValue(new Error("red")); expect(await pide(RELEVO)).toMatchObject({ estado: 200, iceServers: null });
  });
});

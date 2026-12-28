import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// La ruta con todo lo de fuera simulado: la base, el tope, la señal y Cloudflare. Nada sale de aquí.
const g = vi.hoisted(() => ({
  yo: "", token: "", soy: true as boolean | null, admin: false, conv: { archivado_en: null, solo_admin_publica: false } as Record<string, unknown> | null,
  miembros: [] as string[], piloto: null as string[] | null, bajas: [] as string[],
  cuenta: { data: { allowed: true }, error: null } as { data: unknown; error: { code: string } | null }, cuentas: [] as Record<string, unknown>[], niega: "", limites: [] as { clave: string }[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => ({
  ok: true, user: { id: g.yo }, supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: g.token } } }) },
    rpc: async (fn: string) => ({ data: fn === "chat_es_miembro" ? g.soy : g.admin, error: null }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: g.conv, error: null }) }) }) }),
  },
}) }));
vi.mock("@/lib/rate-limit", () => ({ limita: async (_r: Request, o: { clave: string }) => { g.limites.push(o); return { ok: true }; }, respuesta429: () => new Response() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  rpc: async (_f: string, a: Record<string, unknown>) => { g.cuentas.push(a); return g.niega && String(a.p_bucket).includes(g.niega) ? { data: { allowed: false }, error: null } : g.cuenta; },
  from: (tabla: string) => ({ select: () => ({
    eq: () => (tabla === "chat_ajustes" ? { maybeSingle: async () => ({ data: { activo: g.piloto === null, piloto: g.piloto ?? [] }, error: null }) } : Promise.resolve({ data: g.miembros.map((user_id) => ({ user_id })), error: null })),
    in: (_c: string, ids: string[]) => ({ is: async () => ({ data: ids.filter((x) => !g.bajas.includes(x)).map((id) => ({ id })), error: null }) }),
  }) }),
}) }));
import { POST } from "@/app/api/chat/pantalla/route";
import { apiQueNoSePractica } from "@/lib/ensenanza-general";
import { CADUCA_MS } from "../pantalla";
import { RELEVOS_AL_MES, RELEVOS_POR_PERSONA_Y_HORA } from "./pantalla";

const id = (n: string) => "00000000-0000-0000-0000-" + n.padStart(12, "0");
const YO = id("a0"), ANA = id("a1"), LUIS = id("a2"), C = id("c1"), S = id("51"), P = id("91"), Q = id("92");
const LATIDO = { accion: "latido", c: C, p: P }, SENAL = { accion: "senal", c: C, s: S, para: ANA, de: P, a: Q, dato: { k: "adios" } }, RELEVO = { accion: "relevo", c: C, pase: "inventado-del-todo.firma" };
const token = (m: string) => "e30." + btoa(JSON.stringify({ amr: [{ method: m, timestamp: 1 }] })) + ".firma";
const red = vi.fn(async (_u: string, _i: RequestInit) => new Response(null, { status: 202 }));
const pide = async (x: unknown) => { const r = await POST(new Request("http://x/api/chat/pantalla", { method: "POST", body: JSON.stringify(x) })); return { estado: r.status, ...(await r.json()) }; };
/** Como si llamara otra persona: el turno que le daría el servidor. */
const como = async (yo: string, x: unknown) => { const antes = g.yo; g.yo = yo; try { return await pide(x); } finally { g.yo = antes; } };
const emitido = () => red.mock.calls.filter(([u]) => u.includes("/realtime/")).flatMap(([, i]) => JSON.parse(String(i.body)).messages as { topic: string; event: string; private: boolean; payload: unknown }[]);

beforeEach(() => {
  Object.assign(g, { yo: YO, token: token("password"), soy: true, admin: false, conv: { archivado_en: null, solo_admin_publica: false }, miembros: [YO, ANA, LUIS], piloto: null, bajas: [], cuenta: { data: { allowed: true }, error: null }, cuentas: [], niega: "", limites: [] });
  red.mockClear(); red.mockImplementation(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", red);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://base.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-falsa");
  vi.stubEnv("CLOUDFLARE_TURN_KEY_ID", ""); vi.stubEnv("CLOUDFLARE_TURN_API_TOKEN", ""); vi.stubEnv("PANTALLA_RELEVOS_AL_MES", "");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("quién puede", () => {
  it("el latido llega a los miembros, por su tema privado, firmado por el servidor", async () => {
    const r = await pide({ ...LATIDO, q: ANA });
    expect(r).toMatchObject({ estado: 200, ok: true, miembros: [YO, ANA, LUIS] });
    expect(emitido()).toEqual([YO, ANA, LUIS].map((u) => ({ topic: "chat:u:" + u, event: "pantalla", private: true, payload: { t: "abierta", c: C, s: r.s, q: YO, p: P, d: r.d, r: r.relevo } })));
    expect(JSON.stringify(emitido())).not.toContain(r.pase);   // el turno solo lo recibe su dueño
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
    const { pase } = await pide(LATIDO); red.mockClear();
    g.conv = { archivado_en: "2026-12-01", solo_admin_publica: false }; await no(LATIDO); await no(SENAL);
    expect((await pide({ accion: "cierra", c: C, pase })).estado).toBe(200);
  });
  it("canal de anuncios: comparte un admin; los demás miran", async () => {
    g.conv = { archivado_en: null, solo_admin_publica: true }; await no(LATIDO);
    expect((await pide(SENAL)).estado).toBe(200);
    g.admin = true; expect((await pide(LATIDO)).estado).toBe(200);
  });
  it("en modo enseñanza la corta el middleware", () => { expect(apiQueNoSePractica("POST", "/api/chat/pantalla")).toBe(true); });
  it("mal hecho: 400; y lleva tope por persona", async () => { expect((await pide({ accion: "x" })).estado).toBe(400); await pide(LATIDO); expect(g.limites).toMatchObject([{ clave: "chat-pantalla", max: 120 }]); });
});

describe("el turno es de quien lo empezó", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("ni la sesión ni la hora que mande el navegador valen", async () => {
    const t = Date.now(), r = await pide({ ...LATIDO, s: S, d: 1 });
    expect(r.s).not.toBe(S); expect(r.d).toBeGreaterThanOrEqual(t);
  });
  it("al renovar siguen siendo las mismas", async () => {
    vi.useFakeTimers(); const a = await pide(LATIDO); vi.advanceTimersByTime(15_000); const b = await pide({ ...LATIDO, pase: a.pase });
    expect([b.s, b.d]).toEqual([a.s, a.d]); expect(b.pase).not.toBe(a.pase);
  });
  it("el pase de otro no sirve: ni para latir, ni para cerrar, ni cambiándole algo", async () => {
    const a = await como(ANA, LATIDO); red.mockClear();
    const [carga, firma] = (a.pase as string).split("."), dice = JSON.parse(Buffer.from(carga, "base64url").toString());
    const cambiado = (x: object) => Buffer.from(JSON.stringify({ ...dice, ...x })).toString("base64url") + "." + firma;
    for (const pase of [a.pase, a.relevo, cambiado({ q: YO }), cambiado({ q: YO, d: 1 }), cambiado({}) + ".x", carga + "." + "A".repeat(43)]) {
      expect((await pide({ ...LATIDO, pase })).estado, pase).toBe(403);
      expect((await pide({ accion: "cierra", c: C, pase })).estado, pase).toBe(403);
    }
    expect(emitido()).toEqual([]);
  });
  it("ni el propio en otra conversación o en otra página, ni el del relevo como turno", async () => {
    const a = await pide(LATIDO); red.mockClear();
    for (const x of [{ ...LATIDO, c: id("c2"), pase: a.pase }, { ...LATIDO, p: Q, pase: a.pase }, { ...LATIDO, pase: a.relevo }, { accion: "cierra", c: id("c2"), pase: a.pase }]) expect((await pide(x)).estado).toBe(403);
    expect(emitido()).toEqual([]);
  });
  it("guardarse un pase viejo no guarda el sitio: sin latir un minuto, la hora vuelve a empezar", async () => {
    vi.useFakeTimers(); const a = await pide(LATIDO); vi.advanceTimersByTime(CADUCA_MS + 1); const otro = await como(ANA, LATIDO); vi.advanceTimersByTime(1);
    const b = await pide({ ...LATIDO, pase: a.pase }); expect(b.s).toBe(a.s); expect(b.d).toBeGreaterThan(otro.d);
    vi.advanceTimersByTime(25 * 3600_000); expect((await pide({ ...LATIDO, pase: b.pase })).estado).toBe(403);
  });
  it("la «cerrada» lleva la sesión del pase, no la que se pida", async () => {
    const a = await pide(LATIDO); red.mockClear(); await pide({ accion: "cierra", c: C, s: S, pase: a.pase });
    expect(emitido()[0].payload).toEqual({ t: "cerrada", c: C, s: a.s, q: YO });
  });
  it("sin la llave del servidor no se firma nada", async () => { vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", ""); expect((await pide(LATIDO)).estado).toBe(503); });
});

describe("el relevo", () => {
  const con = () => {
    vi.stubEnv("CLOUDFLARE_TURN_KEY_ID", "llave"); vi.stubEnv("CLOUDFLARE_TURN_API_TOKEN", "secreto");
    red.mockImplementation(async (u) => (u.includes("cloudflare") ? Response.json({ iceServers: [{ urls: ["turn:x"], username: "u", credential: "c" }] }, { status: 201 }) : new Response(null, { status: 202 })));
  };
  const aCloudflare = () => red.mock.calls.filter(([u]) => u.includes("cloudflare"));
  /** Ana comparte y yo pido el relevo con el pase que me llegó. */
  const pideCon = async (pase?: string) => pide({ accion: "relevo", c: C, pase: pase ?? (await como(ANA, LATIDO)).relevo });
  afterEach(() => { vi.useRealTimers(); });

  it("sin variables no hay, y ni se cuenta", async () => { expect((await pideCon()).iceServers).toBeNull(); expect(aCloudflare()).toEqual([]); expect(g.cuentas).toEqual([]); });
  it("con ellas, una hora; el secreto no sale; primero se cuenta a la persona", async () => {
    con();
    const r = await pideCon();
    expect(r.iceServers).toEqual([{ urls: ["turn:x"], username: "u", credential: "c" }]);
    expect(JSON.stringify(r)).not.toContain("secreto");
    expect(JSON.parse(String(aCloudflare()[0][1].body))).toEqual({ ttl: 3600 });
    expect(g.cuentas).toEqual([
      { p_bucket: "chat-pantalla-relevo:h:" + YO, p_max: RELEVOS_POR_PERSONA_Y_HORA, p_window_seconds: 3600 },
      { p_bucket: "chat-pantalla-relevo:m:" + YO, p_max: RELEVOS_AL_MES / 10, p_window_seconds: 2_592_000 },
      { p_bucket: "chat-pantalla-relevo", p_max: RELEVOS_AL_MES, p_window_seconds: 2_592_000 },
    ]);
  });
  it("si nadie comparte no hay pase que valga, y no se cuenta nada", async () => {
    con(); vi.useFakeTimers();
    const a = await como(ANA, LATIDO);
    expect((await pide(RELEVO)).estado).toBe(403);
    expect((await pideCon(a.pase)).estado).toBe(403);
    expect((await pide({ ...RELEVO, c: id("c2"), pase: a.relevo })).estado).toBe(403);
    vi.advanceTimersByTime(CADUCA_MS + 1); expect((await pideCon(a.relevo)).estado).toBe(403);
    expect([g.cuentas, aCloudflare()]).toEqual([[], []]);
  });
  it("si quien compartía ya no es miembro, tampoco", async () => { con(); const a = await como(ANA, LATIDO); g.miembros = [YO, LUIS]; expect((await pideCon(a.relevo)).estado).toBe(403); expect(g.cuentas).toEqual([]); });
  it.each([":h:", ":m:"])("a quien se pasa de lo suyo (%s) se le niega sin tocar el contador de todos", async (niega) => {
    con(); g.niega = niega; expect((await pideCon()).iceServers).toBeNull();
    expect(g.cuentas.some((x) => x.p_bucket === "chat-pantalla-relevo")).toBe(false); expect(aCloudflare()).toEqual([]);
  });
  it("al tope del mes, si no se puede contar, o con el tope a 0 o mal puesto: no hay", async () => {
    con();
    g.cuenta = { data: { allowed: false }, error: null }; expect((await pideCon()).iceServers).toBeNull();
    g.cuenta = { data: null, error: { code: "XX" } }; expect((await pideCon()).iceServers).toBeNull();
    g.cuenta = { data: { allowed: true }, error: null };
    for (const n of ["0", "muchos", "-1"]) { vi.stubEnv("PANTALLA_RELEVOS_AL_MES", n); expect((await pideCon()).iceServers).toBeNull(); }
    expect(aCloudflare()).toEqual([]);
  });
  it("si Cloudflare falla, no hay y no revienta", async () => {
    con(); const { relevo } = await como(ANA, LATIDO);
    red.mockImplementation(async () => new Response(null, { status: 500 })); expect(await pideCon(relevo)).toMatchObject({ estado: 200, iceServers: null });
    red.mockRejectedValue(new Error("red")); expect(await pideCon(relevo)).toMatchObject({ estado: 200, iceServers: null });
  });
});

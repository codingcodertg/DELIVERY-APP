import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const g = vi.hoisted(() => ({
  cookies: new Map<string, string>(), sesion: true, comoOtra: false, tope: false, estados: ["approved"] as (string | null | Error)[], sinUso: false, marca: "", limpio: [] as string[], limpiaFalla: null as null | { code: string }, tocado: [] as unknown[], error: null as null | { code: string }, sinLlave: false,
  tabla: new Map<string, string>(), borradas: [] as string[], base: 204,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({
  get: (k: string) => (g.cookies.has(k) ? { value: g.cookies.get(k) } : undefined),
  set: (k: string, v: string) => void g.cookies.set(k, v), delete: (k: string) => void g.cookies.delete(k) }) }));
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => g.sesion
  ? { ok: true, user: { id: "u1" }, supabase: { rpc: async (n: string, a: unknown) => { g.tocado.push(n, a); return { error: g.sinUso ? { message: "x" } : null }; }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { language: "es" } }) }) }) }), auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) } } }
  : { ok: false, response: new Response(null, { status: 401 }) } }));
vi.mock("@/lib/impersonation", () => ({ sesionDeEntrarComo: () => g.comoOtra }));
vi.mock("@/lib/rate-limit", () => ({ limita: async () => ({ ok: !g.tope, reset: 1 }), respuesta429: () => new Response(null, { status: 429 }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => {
  if (g.sinLlave) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY");
  return { schema: () => ({ from: () => ({ delete: () => ({ like: async (_c: string, v: string) => { g.limpio.push("web " + v); return { error: g.limpiaFalla }; } }) }) }),
    from: () => ({
    delete: () => ({ eq: async (c: string, v: string) => { g.limpio.push(`app ${c}=${v}`); return { error: g.limpiaFalla }; } }),
    select: () => ({ eq: () => ({ maybeSingle: async () => {
      // Lo que Security contesta cada vez; el último se repite. null: no hay fila.
      const s = g.estados.length > 1 ? g.estados.shift()! : g.estados[0];
      return s instanceof Error ? { data: null, error: { message: "x" } } : { data: s ? { status: s } : null, error: null };
    } }) }),
    upsert: async (f: { token: string; user_id: string; platform: string }, o: { onConflict: string }) => {
      expect(o.onConflict).toBe("token");
      g.marca = f.platform;
      if (!g.error) g.tabla.set(f.token, f.user_id);
      return { error: g.error };
    } }) };
} }));

const fcm = vi.hoisted(() => ({ sendPush: vi.fn(async (t: string[], _m: { body: string; data?: Record<string, string> }) => ({ sent: t.length, dead: [] as string[] })) }));
vi.mock("@/lib/fcm", () => fcm);

import { DELETE, POST } from "@/app/api/push/app/route";
import { COOKIE_DE_LA_APP } from "@/lib/avisos-web/olvida";
import { COOKIE_RETORNO } from "@/lib/impersonation-cookie";
import { COOKIE_ENSENANZA } from "@/lib/ensenanza-general";

const TOKEN = "cAbC-1_2:" + "A".repeat(120), OTRO = "zZz:" + "B".repeat(120);
const pide = (method: string, body: unknown) => new Request("http://x/api/push/app", { method, headers: { cookie: "rtg_device=abcd-1234" }, body: JSON.stringify(body) });
const post = (body: unknown = { token: TOKEN }) => POST(pide("POST", body));
const borra = (body: unknown = { token: TOKEN }) => DELETE(pide("DELETE", body));
const FILA = (t: string) => "DELETE http://base.test/rest/v1/device_tokens?token=eq." + encodeURIComponent(t);

beforeEach(() => {
  g.cookies.clear(); g.tabla.clear(); g.borradas = [];
  g.sesion = true; g.comoOtra = g.tope = g.sinUso = g.sinLlave = false; g.estados = ["approved"]; g.tocado = []; g.limpio = []; g.limpiaFalla = null; g.marca = ""; g.error = null; g.base = 204;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://base.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-falsa");
  vi.stubGlobal("fetch", vi.fn(async (u: string, i: RequestInit) => { g.borradas.push(i.method + " " + u); return new Response(null, { status: g.base }); }));
  return () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); };
});

const NEGADAS: [string, () => void, number][] = [
  ["sin sesión", () => { g.sesion = false; }, 401],
  ["con la cookie de retorno de «Cambiar usuario»", () => g.cookies.set(COOKIE_RETORNO, "x"), 409],
  ["con una sesión de «entrar como» sin cookie", () => { g.comoOtra = true; }, 409],
  ["en modo enseñanza", () => g.cookies.set(COOKIE_ENSENANZA, "1"), 403],
  ["pasado el tope", () => { g.tope = true; }, 429],
];
const MALOS = [undefined, null, 7, "", "corto", "con espacio " + "a".repeat(40), "a".repeat(2000)];

describe("la prueba", () => {
  const prueba = async () => { vi.useFakeTimers(); try { const r = post({ token: TOKEN, prueba: true }); await vi.advanceTimersByTimeAsync(5000); return await r; } finally { vi.useRealTimers(); } };
  beforeEach(() => { fcm.sendPush.mockClear(); });
  it("solo a ese teléfono, en su idioma y sin nada de nadie", async () => {
    expect((await prueba()).status).toBe(200);
    expect(fcm.sendPush.mock.calls).toEqual([[[TOKEN], { title: "iFloor", body: "Listo: las notificaciones funcionan en este teléfono.", data: { kind: "prueba", pantalla: "ajustes" } }]]);
  });
  it("si el token está muerto se borra y se dice", async () => {
    fcm.sendPush.mockResolvedValueOnce({ sent: 0, dead: [TOKEN] });
    const r = await prueba();
    expect([r.status, await r.json()]).toEqual([502, { error: "no-enviada", caducada: true }]);
    expect(g.borradas).toEqual([FILA(TOKEN)]);
  });
  it("sin pedirla no se manda nada, y las puertas son las mismas", async () => {
    await post();
    g.comoOtra = true;
    expect((await prueba()).status).toBe(409);
    expect(fcm.sendPush).not.toHaveBeenCalled();
  });
});

describe("POST /api/push/app", () => {
  it("el teléfono que era de otra persona pasa a quien tiene la sesión, diga lo que diga el cuerpo", async () => {
    g.tabla.set(TOKEN, "u0");
    expect((await post({ token: TOKEN, user_id: "u0" })).status).toBe(200);
    expect([...g.tabla]).toEqual([[TOKEN, "u1"]]);
    expect(g.cookies.get(COOKIE_DE_LA_APP)).toBe(TOKEN);
    expect(g.borradas).toEqual([]);
  });
  it("si Firebase cambió el token, el de antes se borra", async () => {
    g.cookies.set(COOKIE_DE_LA_APP, OTRO);
    await post();
    expect(g.borradas).toEqual([FILA(OTRO)]);
    expect(g.cookies.get(COOKIE_DE_LA_APP)).toBe(TOKEN);
  });
  it.each([...NEGADAS, ["desde un dispositivo revocado en Security", () => { g.estados = ["revoked"]; }, 403],
    ["si no se pudo leer el dispositivo", () => { g.estados = [new Error()]; }, 503], ["si Security no conoce el dispositivo", () => { g.estados = [null]; }, 503],
    ["si no se pudo apuntar quién lo usa", () => { g.sinUso = true; }, 503],
    ["si la base falla", () => { g.error = { code: "x" }; }, 503], ["sin la llave del servidor", () => { g.sinLlave = true; }, 503]] as typeof NEGADAS)("%s no guarda nada", async (_n, prepara, status) => {
    prepara();
    expect((await post()).status).toBe(status);
    expect(g.tabla.size).toBe(0);
    expect(g.cookies.has(COOKIE_DE_LA_APP)).toBe(false);
  });
  it("sin id de dispositivo, o con uno que no lo es: 400, y no guarda nada", async () => {
    for (const cookie of ["", "rtg_device=x", "rtg_device=a%20b%3Bdrop"]) {
      const r = await POST(new Request("http://x/api/push/app", { method: "POST", headers: { cookie }, body: JSON.stringify({ token: TOKEN }) }));
      expect([r.status, g.tabla.size, g.tocado]).toEqual([400, 0, []]);
    }
  });
  it("antes de guardar, Security sabe que esta persona usa este dispositivo: por ahí se borra al revocar", async () => {
    await post();
    expect(g.tocado).toEqual(["security_touch_device", { p_device: "abcd-1234", p_user_agent: "", p_kind: "browser", p_bound: false }]);
  });
  it("el registro lleva el id de su dispositivo: por ahí se mira en cada envío", async () => {
    await post();
    expect(g.marca).toBe("android.abcd-1234");
  });
  it.each([["y se borra lo que tuviera apuntado", null], ["y si no se pudo borrar, se niega igual", { code: "x" }]])("revocado: 403, %s", async (_n, falla) => {
    g.estados = ["revoked"]; g.limpiaFalla = falla;
    expect((await post()).status).toBe(403);
    expect(g.limpio.sort()).toEqual(["app platform=android.abcd-1234", "web %#%.abcd-1234"]);
    // Y el que presenta, que puede ser una fila de antes, sin id.
    expect(g.borradas).toEqual([FILA(TOKEN)]);
    expect(g.tabla.size).toBe(0);
  });
  it.each(MALOS)("un token que no lo es (%#): 400", async (token) => {
    expect((await post({ token })).status).toBe(400);
    expect(g.tabla.size).toBe(0);
  });
});

describe("DELETE /api/push/app: solo el token que se presenta", () => {
  it("borra ese y ninguno más, y quita su cookie", async () => {
    g.cookies.set(COOKIE_DE_LA_APP, TOKEN);
    expect((await borra({ token: TOKEN, user_id: "u0", todos: true })).status).toBe(200);
    expect(g.borradas).toEqual([FILA(TOKEN)]);
    expect(g.cookies.has(COOKIE_DE_LA_APP)).toBe(false);
  });
  it.each(MALOS)("sin presentar un token (%#): 400, aunque haya cookie", async (token) => {
    g.cookies.set(COOKIE_DE_LA_APP, TOKEN);
    expect((await borra({ token })).status).toBe(400);
    expect(g.borradas).toEqual([]);
  });
  it.each(NEGADAS)("%s no borra nada", async (_n, prepara, status) => {
    prepara();
    expect((await borra()).status).toBe(status);
    expect(g.borradas).toEqual([]);
  });
  it("lo que se presenta va codificado: no se cuela otro filtro", async () => {
    await borra({ token: "x&user_id=neq.0" + "a".repeat(40) });
    expect([...new URL(g.borradas[0].slice("DELETE ".length)).searchParams.keys()]).toEqual(["token"]);
  });
  it("si la base falla: 503, y la cookie se queda para la salida", async () => {
    g.base = 500;
    g.cookies.set(COOKIE_DE_LA_APP, TOKEN);
    expect((await borra()).status).toBe(503);
    expect(g.cookies.has(COOKIE_DE_LA_APP)).toBe(true);
  });
});

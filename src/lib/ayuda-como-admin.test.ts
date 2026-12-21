import { beforeEach, describe, expect, it, vi } from "vitest";

/** Ayuda 99f9d90f: lo que un admin manda dentro de «Cambiar usuario» es del admin. Las rutas reales, con la base de mentira. */
vi.mock("server-only", () => ({}));

const HORA = Date.parse("2026-12-21T15:00:00.000Z");
const f = vi.hoisted(() => ({
  metodo: "otp", cookie: null as string | null, rolDelAdmin: "admin",
  entradas: [] as { actor_id: string; created_at: string }[],
  conSesion: [] as Record<string, unknown>[], conLlave: [] as Record<string, unknown>[],
  movidos: [] as [string, string][], correos: [] as Record<string, unknown>[],
  rpc: [] as [string, Record<string, unknown>][], errorDeRpc: null as null | { code: string; message: string },
}));

const inserta = (en: Record<string, unknown>[]) => (x: Record<string, unknown>) => {
  en.push(x);
  return { select: () => ({ maybeSingle: async () => ({ data: { id: "fila-1" }, error: null }) }) };
};
const token = () => `h.${btoa(JSON.stringify({ amr: [{ method: f.metodo, timestamp: Date.parse("2026-12-21T15:00:00.000Z") / 1000 }] }))}.f`;

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (f.cookie ? { value: f.cookie } : undefined) }) }));
vi.mock("@/lib/rate-limit", () => ({ limita: async () => ({ ok: true }), respuesta429: () => new Response(null, { status: 429 }) }));
vi.mock("@/lib/api-auth", () => ({
  requireUser: async () => ({
    ok: true, user: { id: "persona", email: "persona@empresa.test" },
    supabase: {
      auth: { getSession: async () => ({ data: { session: { access_token: token(), user: { id: "persona" } } } }) },
      from: () => ({ insert: inserta(f.conSesion), select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "s1", deleted_at: null }, error: null }) }) }) }),
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabla: string) => {
      if (tabla === "security_events") {
        const q = { eq: () => q, gte: () => q, lte: async () => ({ data: f.entradas, error: null }) };
        return { select: () => q };
      }
      if (tabla === "profiles") {
        return { select: () => ({ in: async () => ({ error: null, data: [
          { id: "persona", full_name: "Ana Ventas", role: "sales" }, { id: "jefe", full_name: "Admin Uno", role: f.rolDelAdmin },
        ] }) }) };
      }
      if (tabla === "help_requests") return { insert: inserta(f.conLlave), update: () => ({ eq: async () => ({ error: null }) }) };
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) };
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "admin@empresa.test" } } }) } },
    storage: { from: () => ({
      move: async (a: string, b: string) => { f.movidos.push([a, b]); return { error: null }; },
      createSignedUrl: async () => ({ data: { signedUrl: "https://firmado/x" }, error: null }),
    }) },
    rpc: async (n: string, p: Record<string, unknown>) => { f.rpc.push([n, p]); return { error: f.errorDeRpc }; },
  }),
}));

import { POST as pideAyuda } from "@/app/api/help/route";
import { POST as responde } from "@/app/api/help/reply/route";

const manda = (ruta: typeof pideAyuda, cuerpo: unknown) => ruta(new Request("http://localhost/api/help", { method: "POST", body: JSON.stringify(cuerpo) }));
const SOLICITUD = { message: "prueba", page: "/routes", senderName: "Ana Ventas", senderEmail: "falso@x.test", role: "Sales", lang: "en", ubicacion: { en: "Deliveries", es: "Entregas" }, archivos: [{ path: "persona/a.png", nombre: "a.png" }] };
const galleta = (adminId: string) => JSON.stringify({ refresh: "r", adminId, comoId: "persona", inicio: HORA });

beforeEach(() => {
  Object.assign(f, { metodo: "otp", cookie: galleta("jefe"), rolDelAdmin: "admin", entradas: [{ actor_id: "jefe", created_at: new Date(HORA - 300).toISOString() }],
    conSesion: [], conLlave: [], movidos: [], correos: [], rpc: [], errorDeRpc: null });
  process.env.RESEND_API_KEY = "llave-de-prueba";
  process.env.NOTIFY_FROM_EMAIL = "Soporte <soporte@example.test>";
  vi.stubGlobal("fetch", vi.fn(async (_u: string, i: { body: string }) => { f.correos.push(JSON.parse(i.body)); return { ok: true, status: 200, text: async () => "" }; }));
});

describe("solicitud dentro de «Cambiar usuario»", () => {
  it("se guarda a nombre del admin, con el contexto y sus adjuntos; nada a nombre de la persona", async () => {
    const res = await manda(pideAyuda, SOLICITUD);
    expect(await res.json()).toMatchObject({ ok: true, comoAdmin: true });
    expect(f.conSesion).toEqual([]);
    expect(f.conLlave).toHaveLength(1);
    expect(f.conLlave[0]).toMatchObject({
      user_id: "jefe", sender_name: "Admin Uno", sender_email: "admin@empresa.test", role_label: "Admin",
      location_en: "Deliveries — Change user: viewing as Ana Ventas", location_es: "Entregas — Cambiar usuario: viendo como Ana Ventas",
      files: [{ path: "jefe/a.png", nombre: "a.png" }],
    });
    expect(f.movidos).toEqual([["persona/a.png", "jefe/a.png"]]);
    expect(f.correos[0]).toMatchObject({ reply_to: "admin@empresa.test" });
    expect(String(f.correos[0].subject)).toContain("Admin Uno");
  });

  it("si no se puede comprobar al admin, no se guarda ni se manda nada", async () => {
    for (const cambio of [{ entradas: [] }, { cookie: galleta("otro") }, { rolDelAdmin: "manager" }]) {
      Object.assign(f, { cookie: galleta("jefe"), rolDelAdmin: "admin", entradas: [{ actor_id: "jefe", created_at: new Date(HORA).toISOString() }], ...cambio });
      expect((await manda(pideAyuda, SOLICITUD)).status).toBe(409);
    }
    expect([...f.conSesion, ...f.conLlave, ...f.correos]).toEqual([]);
  });

  it("con contraseña, una cookie inventada no cambia nada: sigue siendo de la persona", async () => {
    f.metodo = "password";
    expect(await (await manda(pideAyuda, SOLICITUD)).json()).toMatchObject({ ok: true, comoAdmin: false });
    expect(f.conLlave).toEqual([]);
    expect(f.conSesion[0]).toMatchObject({ user_id: "persona", location_en: "Deliveries" });
  });
});

describe("respuesta dentro de «Cambiar usuario»", () => {
  it("va a nombre del admin por la función de la 433", async () => {
    expect((await manda(responde, { request_id: "s1", body: " hola " })).status).toBe(200);
    expect(f.rpc[0]).toMatchObject(["help_reply_while_viewing", { p_request: "s1", p_admin: "jefe", p_body: "hola" }]);
  });
  it("sin la 433 no se manda nada y se dice que vuelva a su cuenta", async () => {
    f.errorDeRpc = { code: "PGRST202", message: "no function" };
    const res = await manda(responde, { request_id: "s1", body: "hola" });
    expect(res.status).toBe(409);
    expect((await res.json()).suplantacion.en).toContain("Go back to your account");
  });
  it("si no se puede comprobar al admin, no se manda", async () => {
    f.entradas = [];
    expect((await manda(responde, { request_id: "s1", body: "hola" })).status).toBe(409);
    expect(f.rpc).toEqual([]);
  });
  it("una sesión normal con una cookie vieja no escribe aquí: se le dice que use su sesión", async () => {
    f.metodo = "password";
    expect(await (await manda(responde, { request_id: "s1", body: "hola" })).json()).toEqual({ normal: true });
    expect(f.rpc).toEqual([]);
  });
});

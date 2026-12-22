import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextResponse } from "next/server";
import { empaquetar } from "@/lib/impersonation-cookie";

/**
 * Las piezas de servidor de «cambia tu contraseña al entrar» (D-486), llamadas de verdad con Auth
 * falso. Nada de esto toca Supabase: se mira con qué se llama a `updateUser`, a `updateUserById` y
 * al registro de seguridad.
 */

const falso = vi.hoisted(() => ({
  sesion: { ok: true as boolean, metadata: { must_change_password: true } as Record<string, unknown> },
  retorno: null as string | null,
  updateUser: vi.fn(async (_a?: unknown) => ({ error: null as unknown })),
  logSecurity: vi.fn(async (_a?: unknown) => true),
  updateUserById: vi.fn(async (_id?: unknown, _a?: unknown) => ({ error: null as unknown })),
  usuarioSsr: { id: "chofer-1", email: "maximogarza@users.rtg", user_metadata: { must_change_password: true } as Record<string, unknown> },
  rolSsr: "admin",
}));

const tabla = () => ({
  select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { full_name: "Máximo Garza", role: falso.rolSsr }, error: null }) }) }),
});

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (falso.retorno === null ? undefined : { value: falso.retorno }), delete: () => {} }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
}));
vi.mock("@/lib/api-auth", () => ({
  requireUser: async () =>
    falso.sesion.ok
      ? {
          ok: true,
          user: { id: "chofer-1", email: "maximogarza@users.rtg", user_metadata: falso.sesion.metadata },
          supabase: { auth: { updateUser: falso.updateUser }, from: tabla },
        }
      : { ok: false, response: NextResponse.json({ error: "Not signed in." }, { status: 401 }) },
}));
vi.mock("@/lib/security-log-server", () => ({ logSecurity: falso.logSecurity }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: falso.usuarioSsr }, error: null }) },
    from: tabla,
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { getUserById: async () => ({ data: { user: { email: "x@y" } } }), updateUserById: falso.updateUserById } },
    from: tabla,
  }),
}));

import { POST as cambiar } from "@/app/api/profile/password/forced/route";
import { POST as restablecer } from "@/app/api/reset-password/route";
import { GET as estado } from "@/app/api/impersonate/state/route";
import ChangePasswordPage from "@/app/change-password/page";

const pide = (cuerpo: unknown) =>
  cambiar(new Request("http://localhost/api/profile/password/forced", { method: "POST", body: JSON.stringify(cuerpo) }));
const retornoValido = () => empaquetar({ refresh: "rt", adminId: "admin-1", comoId: "chofer-1", inicio: Date.now() });

beforeEach(() => {
  falso.sesion = { ok: true, metadata: { must_change_password: true } };
  falso.retorno = null;
  falso.usuarioSsr = { id: "chofer-1", email: "maximogarza@users.rtg", user_metadata: { must_change_password: true } };
  falso.rolSsr = "admin";
  for (const s of [falso.updateUser, falso.logSecurity, falso.updateUserById]) s.mockClear();
  falso.updateUser.mockImplementation(async () => ({ error: null }));
});

describe("POST /api/profile/password/forced", () => {
  it("con la marca: cambia la contraseña y QUITA la marca en la misma llamada, y lo apunta", async () => {
    const r = await pide({ nueva: "camion-azul-9" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(falso.updateUser.mock.calls).toEqual([[{ password: "camion-azul-9", data: { must_change_password: false } }]]);
    expect(falso.logSecurity).toHaveBeenCalledTimes(1);
    const fila = falso.logSecurity.mock.calls[0][0] as Record<string, unknown>;
    expect(fila).toMatchObject({ actorId: "chofer-1", targetId: "chofer-1", targetName: "Máximo Garza", kind: "password_changed" });
    // Nunca la contraseña en el registro.
    expect(JSON.stringify(fila)).not.toContain("camion-azul-9");
  });

  it("sin la marca no cambia nada: el camino sin la actual es SOLO para la temporal", async () => {
    falso.sesion.metadata = { must_change_password: false };
    const r = await pide({ nueva: "camion-azul-9" });
    expect(r.status).toBe(409);
    expect((await r.json()).codigo).toBe("no_hace_falta");
    expect(falso.updateUser).not.toHaveBeenCalled();
    expect(falso.logSecurity).not.toHaveBeenCalled();
  });

  it("dentro de «Entrar como», el admin no puede cambiársela", async () => {
    falso.retorno = retornoValido();
    const r = await pide({ nueva: "camion-azul-9" });
    expect(r.status).toBe(403);
    expect((await r.json()).codigo).toBe("suplantando");
    expect(falso.updateUser).not.toHaveBeenCalled();
  });

  it("sin sesión: 401", async () => {
    falso.sesion.ok = false;
    expect((await pide({ nueva: "camion-azul-9" })).status).toBe(401);
    expect(falso.updateUser).not.toHaveBeenCalled();
  });

  it("la misma regla que la pantalla: solo corta (menos de 8)", async () => {
    for (const [nueva, codigo] of [["tracker", "corta"], ["corta", "corta"], ["", "corta"], ["abcdefg", "corta"]] as const) {
      const r = await pide({ nueva });
      expect(r.status, nueva).toBe(400);
      expect((await r.json()).codigo, nueva).toBe(codigo);
    }
    expect(falso.updateUser).not.toHaveBeenCalled();
  });

  it("si Supabase la rechaza, se dice por qué y no se apunta nada", async () => {
    falso.updateUser.mockImplementation(async () => ({ error: { code: "weak_password", reasons: ["pwned"] } }));
    const r = await pide({ nueva: "password123" });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ ok: false, codigo: "debil", motivos: ["pwned"] });
    expect(falso.logSecurity).not.toHaveBeenCalled();
  });
});

describe("POST /api/reset-password pone la marca", () => {
  it("la contraseña generada va con must_change_password: true, en la misma llamada", async () => {
    const r = await restablecer(new Request("http://localhost/api/reset-password", { method: "POST", body: JSON.stringify({ id: "chofer-1" }) }));
    expect(r.status).toBe(200);
    const { password } = await r.json();
    expect(password).toMatch(/^[A-Z][a-z]+-[A-Z][a-z]+-\d{4}-[a-z]{5}-[a-z]{5}$/);
    expect(falso.updateUserById.mock.calls).toEqual([["chofer-1", { password, user_metadata: { must_change_password: true } }]]);
  });
});

describe("POST /api/reset-password con la contraseña que escribe el admin (2026-12-22)", () => {
  const ESCRITA = "camion-azul-9";
  const manda = (cuerpo: unknown) =>
    restablecer(new Request("http://localhost/api/reset-password", { method: "POST", body: JSON.stringify(cuerpo) }));
  const consolas = () => (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
  // `Error` no sale en JSON.stringify: se mira también su mensaje.
  const dicho = (espias: ReturnType<typeof consolas>) =>
    espias.flatMap((e) => e.mock.calls.flat()).map((x) => (x instanceof Error ? x.message : typeof x === "string" ? x : JSON.stringify(x))).join("\n");
  afterEach(() => { vi.restoreAllMocks(); });

  it("pone ESA contraseña con la marca, en una sola llamada, y no la devuelve ni la apunta", async () => {
    const espias = consolas();
    const r = await manda({ id: "chofer-1", password: ESCRITA });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, typed: true, name: "x@y" });
    expect(falso.updateUserById.mock.calls).toEqual([["chofer-1", { password: ESCRITA, user_metadata: { must_change_password: true } }]]);
    expect(falso.logSecurity).toHaveBeenCalledTimes(1);
    expect(falso.logSecurity.mock.calls[0][0]).toMatchObject({ kind: "password_reset", detail: "Typed by the admin · Escrita por el admin" });
    expect(JSON.stringify(falso.logSecurity.mock.calls)).not.toContain(ESCRITA);
    expect(dicho(espias)).not.toContain(ESCRITA);
  });

  it("quita los espacios de los extremos, como /api/invite", async () => {
    expect((await manda({ id: "chofer-1", password: `  ${ESCRITA} ` })).status).toBe(200);
    expect((falso.updateUserById.mock.calls[0][1] as { password: string }).password).toBe(ESCRITA);
  });

  it("en blanco, con espacios o null: se genera, como sin el campo", async () => {
    for (const password of ["", "   ", null]) {
      falso.updateUserById.mockClear();
      const d = await (await manda({ id: "chofer-1", password })).json();
      expect(d.password).toMatch(/^[A-Z][a-z]+-[A-Z][a-z]+-\d{4}-[a-z]{5}-[a-z]{5}$/);
      expect(d.typed).toBeUndefined();
      expect(falso.updateUserById.mock.calls).toEqual([["chofer-1", { password: d.password, user_metadata: { must_change_password: true } }]]);
    }
  });

  it("corta: 400 con su motivo y no se toca la cuenta", async () => {
    for (const password of ["camion7", " camion7 "]) {
      const r = await manda({ id: "chofer-1", password });
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: "Use at least 8 characters.", codigo: "corta" });
    }
    expect(falso.updateUserById).not.toHaveBeenCalled();
    expect(falso.logSecurity).not.toHaveBeenCalled();
  });

  it("algo que no es texto: 400, en vez de generar otra en silencio", async () => {
    for (const password of [12345678, true, { a: 1 }]) expect((await manda({ id: "chofer-1", password })).status).toBe(400);
    expect(falso.updateUserById).not.toHaveBeenCalled();
  });

  it("si Auth la rechaza por débil: 400 legible, sin el valor aunque el error lo traiga", async () => {
    const espias = consolas();
    falso.updateUserById.mockImplementationOnce(async () => ({ error: Object.assign(new Error(`weak: ${ESCRITA}`), { code: "weak_password", status: 422, reasons: ["pwned"] }) }));
    const r = await manda({ id: "chofer-1", password: ESCRITA });
    expect(r.status).toBe(400);
    const texto = await r.text();
    expect(JSON.parse(texto)).toEqual({ error: "That password is too weak: it appears in a list of leaked passwords.", codigo: "debil", motivos: ["pwned"] });
    expect(texto).not.toContain(ESCRITA);
    expect(dicho(espias)).not.toContain(ESCRITA);
    expect(falso.logSecurity).not.toHaveBeenCalled();
  });

  it("cualquier otro fallo sigue siendo un 500 genérico; al registro van solo el código y el estado", async () => {
    const espias = consolas();
    falso.updateUserById.mockImplementationOnce(async () => ({ error: Object.assign(new Error(`raro: ${ESCRITA}`), { code: "unexpected_failure", status: 500 }) }));
    const r = await manda({ id: "chofer-1", password: ESCRITA });
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: "Could not reset the password." });
    expect(dicho(espias)).toContain("unexpected_failure");
    expect(dicho(espias)).not.toContain(ESCRITA);
    expect(falso.logSecurity).not.toHaveBeenCalled();
  });

  it("quien no es admin: 403 aunque mande una contraseña", async () => {
    falso.rolSsr = "manager";
    expect((await manda({ id: "chofer-1", password: ESCRITA })).status).toBe(403);
    expect(falso.updateUserById).not.toHaveBeenCalled();
  });
});

describe("GET /api/impersonate/state cuenta la marca al banner", () => {
  it("dentro de «Entrar como», dice si esa persona la tiene", async () => {
    falso.retorno = retornoValido();
    expect((await (await estado(new Request("http://localhost/api/impersonate/state"))).json()).cambiaContrasena).toBe(true);
    falso.usuarioSsr.user_metadata = {};
    expect((await (await estado(new Request("http://localhost/api/impersonate/state"))).json()).cambiaContrasena).toBe(false);
  });
});

describe("la página /change-password", () => {
  const abre = (next?: string) => ChangePasswordPage({ searchParams: Promise.resolve(next ? { next } : {}) });

  it("con la marca, enseña el formulario con el nombre y el destino saneado", async () => {
    const el = (await abre("/my-route")) as unknown as { props: Record<string, unknown> };
    expect(el.props).toMatchObject({ nombre: "Máximo Garza", destino: "/my-route" });
  });

  it("un next de fuera no se cuela como destino", async () => {
    const el = (await abre("//evil.com")) as unknown as { props: Record<string, unknown> };
    expect(el.props.destino).toBe("/home");
  });

  it("sin la marca, sigue a su destino", async () => {
    falso.usuarioSsr.user_metadata = {};
    await expect(abre("/my-route")).rejects.toThrow("REDIRECT:/my-route");
  });

  it("dentro de «Entrar como», tampoco se queda aquí", async () => {
    falso.retorno = retornoValido();
    await expect(abre()).rejects.toThrow("REDIRECT:/home");
  });
});

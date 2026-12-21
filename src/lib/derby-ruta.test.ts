import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

// La ruta del Derby: quién entra y qué sale. El cálculo va stubbeado: aquí no se lee ninguna base.
const h = vi.hoisted(() => ({ sesion: true, perfil: null as Record<string, unknown> | null, errorPerfil: null as unknown, calculos: 0, falla: false }));
vi.mock("@/lib/api-auth", () => ({
  requireUser: async () => (h.sesion
    ? { ok: true, user: { id: "u1" }, supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.perfil, error: h.errorPerfil }) }) }) }) } }
    : { ok: false, response: NextResponse.json({ error: "Not signed in." }, { status: 401 }) }),
}));
vi.mock("@/lib/derby-servidor", () => ({
  derbyConCache: async (_r: string, desde: string, hasta: string) => {
    h.calculos++;
    if (h.falla) throw new Error("columna secreta");
    return { desde, hasta, calculado: "2026-12-21T20:00:00.000Z", actualizando: false, parcial: false, cifras: [
      { id: "u1", nombre: "Uno", puntaje: 100, usoPct: 80, precisionPct: 60, eficienciaPct: 71 }, { id: "u2", nombre: "Dos", puntaje: 150, usoPct: 90, precisionPct: 80, eficienciaPct: 88 },
    ] };
  },
}));
import { GET } from "@/app/api/driver-derby/route";

const pide = (q = "") => GET(new Request("http://x/api/driver-derby" + q));
const como = (role: string, extra: Record<string, unknown> = {}) => { h.perfil = { role, permissions: [], module_access: ["deliveries"], ...extra }; };
beforeEach(() => { h.sesion = true; h.errorPerfil = null; h.calculos = 0; h.falla = false; como("driver"); vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("GET /api/driver-derby", () => {
  it("sin sesión, 401 y no calcula nada", async () => {
    h.sesion = false;
    expect((await pide()).status).toBe(401);
    expect(h.calculos).toBe(0);
  });
  it.each(["sales", "manager", "accounting", "warehouse"])("%s: 403, también con permisos sueltos, y no calcula", async (role) => {
    como(role, { permissions: ["deliver", "route_plan"] });
    expect((await pide()).status).toBe(403);
    expect(h.calculos).toBe(0);
  });
  it("sin perfil o sin el módulo de Entregas, 403; perfil ilegible, 503", async () => {
    como("driver", { module_access: [] });
    expect((await pide()).status).toBe(403);
    h.perfil = null;
    expect((await pide()).status).toBe(403);
    h.errorPerfil = { message: "x" };
    expect((await pide()).status).toBe(503);
    expect(h.calculos).toBe(0);
  });
  it("el chofer: puestos y puntajes de todos, el detalle solo del suyo, y ni una clave de más", async () => {
    const r = await pide();
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    const j = await r.json();
    expect(Object.keys(j).sort()).toEqual(["actualizando", "calculado", "carriles", "desde", "hasta", "ok", "parcial", "rango"]);
    expect(j.carriles).toEqual([
      { nombre: "Dos", puntaje: 150, nivel: 120, puesto: 1, propio: false, detalle: null },
      { nombre: "Uno", puntaje: 100, nivel: 60, puesto: 2, propio: true, detalle: { usoPct: 80, precisionPct: 60, eficienciaPct: 71 } },
    ]);
    expect(JSON.stringify(j)).not.toMatch(/"u1"|"u2"/);
  });
  it.each(["admin", "logistics"])("%s: el detalle de todos", async (role) => {
    como(role);
    expect((await (await pide("?range=mesPasado")).json()).carriles.every((c: { detalle: unknown }) => !!c.detalle)).toBe(true);
  });
  it("un rango que no existe, 400; si no se puede leer, 503 sin el detalle de la base", async () => {
    expect((await pide("?range=2020-01-01")).status).toBe(400);
    h.falla = true;
    const r = await pide();
    expect(r.status).toBe(503);
    expect(await r.text()).not.toContain("secreta");
  });
});

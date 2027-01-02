import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

// La base, la sesión y el límite son dobles: aquí no se toca nada de verdad.
const estado = vi.hoisted(() => ({
  user: "u1", quien: { tipo: "propia" } as Record<string, unknown>, limite: ((_u: string) => true) as (u: string) => boolean,
  hoy: { data: [] as unknown[], error: null as unknown }, alInsertar: null as null | { code?: string; message: string }, filas: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => ({ ok: true, user: { id: estado.user }, supabase: {} }) }));
vi.mock("@/lib/admin-detras-servidor", () => ({ quienEscribeDeVerdad: async () => estado.quien }));
vi.mock("@/lib/rate-limit", () => ({
  limita: async (_r: unknown, o: { usuario: string }) => ({ ok: estado.limite(o.usuario), reset: 1 }),
  respuesta429: () => new Response("{}", { status: 429 }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabla: string) => tabla === "profiles"
      ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { full_name: "Ana Demo" } }) }) }) }
      : {
          select: () => ({ is: () => ({ eq: () => ({ gte: () => ({ limit: async () => estado.hoy }) }) }) }),
          insert: async (f: Record<string, unknown>) => { if (!estado.alInsertar) estado.filas.push(f); return { error: estado.alInsertar }; },
        },
  }),
}));
const { POST, GET } = await import("./route");

const cuerpo = (o: object = {}) => ({
  usuario: "u1", tipo: "app", ruta: "/timetracker", version: "1.54.0", componente: "error.tsx", mensaje: "x is not a function", pila: "", sondas: [], intentos: 1,
  escritorio: false, cuando: new Date().toISOString(), dispositivo: {}, ...o,
});
const manda = async (c: unknown) => {
  const r = await POST(new Request("http://x/api/diagnostico", { method: "POST", body: typeof c === "string" ? c : JSON.stringify(c) }));
  return { status: r.status, ...(await r.json()) as { estado?: string } };
};
beforeEach(() => {
  Object.assign(estado, { user: "u1", quien: { tipo: "propia" }, limite: () => true, hoy: { data: [], error: null }, alInsertar: null, filas: [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/diagnostico", () => {
  it("crea una solicitud que no es de nadie, firmada por la app, sin correo", async () => {
    expect(await manda(cuerpo())).toMatchObject({ status: 200, estado: "creada" });
    expect(estado.filas[0]).toMatchObject({ user_id: null, sender_name: "iFloor (automatic report)", sender_email: null, email_to: null, page: "/timetracker" });
    expect(estado.filas[0].message).toContain("Happened to: Ana Demo");
    expect(estado.filas[0].device).toMatchObject({ automatico: { tipo: "app" } });
  });
  it("la misma falla, persona y día tiene siempre el mismo id; la base rechaza la segunda", async () => {
    await manda(cuerpo()); await manda(cuerpo()); await manda(cuerpo({ mensaje: "otra falla distinta" }));
    expect(estado.filas[0].id).toBe(estado.filas[1].id);
    expect(estado.filas[2].id).not.toBe(estado.filas[0].id);
    expect(estado.filas[0].id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    estado.alInsertar = { code: "23505", message: "dup" };
    expect(await manda(cuerpo())).toMatchObject({ status: 200, estado: "repetida" });
  });
  it("la fila cabe en la tabla de verdad (120, 258 y 262), y la segunda choca por el id", async () => {
    await manda(cuerpo({ mensaje: "m".repeat(5000), pila: "p ".repeat(3000), dispositivo: { tipo: "computadora", ancho: 1400 } }));
    const lee = (f: string) => readFileSync(`supabase/migrations/${f}`, "utf8").split("\r\n").join("\n");
    const corta = (sql: string, desde: string, hasta: string) => { const i = sql.indexOf(desde); expect(i, desde).toBeGreaterThan(-1); return sql.slice(i, sql.indexOf(hasta, i) + hasta.length); };
    const db = new PGlite();
    await db.exec(["create table public.profiles (id uuid primary key);",
      corta(lee("120_help_requests.sql"), "create table if not exists public.help_requests", ");\n"),
      corta(lee("258_ayuda_ubicacion_clara.sql"), "alter table public.help_requests", ";"), corta(lee("258_ayuda_ubicacion_clara.sql"), "do $limites$", "end $limites$;"),
      corta(lee("262_ayuda_eliminar_solicitud.sql"), "alter table public.help_requests", ";"), corta(lee("262_ayuda_eliminar_solicitud.sql"), "do $limites$", "end $limites$;")].join("\n"));
    const inserta = () => db.query("insert into public.help_requests (" + Object.keys(estado.filas[0]).join(", ") + ") select " + Object.keys(estado.filas[0]).map((c) => `r.${c}`).join(", ")
      + " from jsonb_populate_record(null::public.help_requests, $1::jsonb) r returning status", [JSON.stringify(estado.filas[0])]);
    expect((await inserta()).rows).toEqual([{ status: "pendiente" }]);
    await expect(inserta()).rejects.toMatchObject({ code: "23505" });
  }, 30_000);
  it("de otra persona: 409 y nada escrito", async () => {
    expect((await manda(cuerpo({ usuario: "u2" }))).status).toBe(409);
    expect((await manda(cuerpo({ usuario: undefined }))).status).toBe(409);
    expect(estado.filas).toHaveLength(0);
  });
  it("dentro de «Cambiar usuario» dice que era el admin; si no se sabe, no se crea", async () => {
    estado.quien = { tipo: "admin", id: "a1", nombre: "Jefa", como: "Ana" };
    await manda(cuerpo());
    expect(estado.filas[0].message).toContain("Jefa (admin, viewing as Ana)");
    estado.quien = { tipo: "dudoso" };
    expect((await manda(cuerpo())).status).toBe(422);
    expect(estado.filas).toHaveLength(1);
  });
  it("topes: por persona, por falla, por día, y el atómico de todos", async () => {
    estado.limite = (u) => u !== "u1";
    expect((await manda(cuerpo())).status).toBe(429);
    estado.limite = (u) => u !== "todos";
    expect((await manda(cuerpo())).estado).toBe("tope");
    estado.limite = () => true;
    estado.hoy = { data: Array.from({ length: 25 }, (_, i) => ({ id: String(i), device: null })), error: null };
    expect((await manda(cuerpo())).estado).toBe("tope");
    expect(estado.filas).toHaveLength(0);
  });
  it("si no puede contar, no crea", async () => {
    estado.hoy = { data: [], error: { message: "timeout" } };
    expect((await manda(cuerpo())).status).toBe(503);
    expect(estado.filas).toHaveLength(0);
  });
  it("cuerpos que no valen", async () => {
    expect((await manda("{")).status).toBe(400);
    expect((await manda({})).status).toBe(400);
    expect((await manda(cuerpo({ pila: "z".repeat(20_000) }))).status).toBe(413);
  });
  it("el listado del demo no existe en producción", async () => { expect((await GET()).status).toBe(404); });
});

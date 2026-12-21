import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rsvpCerrado, topeAlcanzado, TOPES_DEL_RSVP } from "./rsvp";
import { HTML_DE_LA_INVITACION } from "./invitacion";

// La ruta pública del RSVP con una base de mentira. Sin red.
const base = vi.hoisted(() => ({
  cuentas: { total: 0, recientes: 0, ip: 0 } as Record<string, number | null>,
  insertadas: [] as Record<string, string>[],
  limitador: { data: { allowed: true }, error: null } as { data: unknown; error: unknown },
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async () => base.limitador,
    from: () => ({
      select: () => {
        const r = (k: string) => ({ count: base.cuentas[k], error: base.cuentas[k] == null ? { code: "X", message: "falla" } : null });
        return Object.assign(Promise.resolve(r("total")), { gte: async () => r("recientes"), eq: async () => r("ip") });
      },
      insert: async (f: Record<string, string>) => { base.insertadas.push(f); return { error: null }; },
    }),
  }),
}));

import { POST } from "@/app/api/posada/rsvp/route";

const IP = "203.0.113.7";
const manda = async (cuerpo: unknown = { nombre: "Ana Ruiz", asistencia: "si", hp: "" }) => {
  const r = await POST(new Request("https://x/api/posada/rsvp", { method: "POST", headers: { "x-real-ip": IP }, body: JSON.stringify(cuerpo) }));
  return { status: r.status, ...(await r.json()) as { ok: boolean; error?: string } };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T18:00:00Z") });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:1");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-de-prueba");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  base.cuentas = { total: 11, recientes: 1, ip: 3 };
  base.insertadas = [];
  base.limitador = { data: { allowed: true }, error: null };
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("POST /api/posada/rsvp", () => {
  it("guarda una confirmación normal; la IP va como HMAC, no en claro ni como hash sin llave", async () => {
    expect(await manda()).toMatchObject({ status: 200, ok: true });
    expect(base.insertadas).toHaveLength(1);
    const h = base.insertadas[0].ip_hash;
    expect(h).toMatch(/^[0-9a-f]{32}$/);
    expect(h).not.toBe(createHash("sha256").update(`posada-2026:${IP}`).digest("hex").slice(0, 32));
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "otra-llave");
    await manda();
    expect(base.insertadas[1].ip_hash).not.toBe(h);
  });
  it("al pasar la fiesta: 410 «cerrado» y no guarda", async () => {
    vi.setSystemTime(new Date("2026-12-23T06:00:00Z"));
    expect(await manda()).toMatchObject({ status: 410, error: "cerrado" });
    expect(base.insertadas).toHaveLength(0);
  });
  it("con el limitador caído, los topes de la tabla siguen", async () => {
    base.limitador = { data: null, error: { code: "caido", message: "x" } };
    expect((await manda()).status).toBe(200);
    base.cuentas.recientes = TOPES_DEL_RSVP.recientes;
    expect(await manda()).toMatchObject({ status: 429, error: "muchos" });
    base.cuentas = { total: TOPES_DEL_RSVP.total, recientes: 0, ip: 0 };
    expect(await manda()).toMatchObject({ status: 409, error: "lleno" });
    expect(base.insertadas).toHaveLength(1);
  });
  it("si no se puede contar: 503 y no guarda", async () => {
    for (const k of ["total", "recientes", "ip"]) {
      base.cuentas = { total: 1, recientes: 1, ip: 1, [k]: null };
      expect(await manda()).toMatchObject({ status: 503, error: "no-disponible" });
    }
    expect(base.insertadas).toHaveLength(0);
  });
});

describe("cierre, topes y avisos del formulario", () => {
  it("cierra a medianoche de Texas del 22 al 23", () => {
    expect(rsvpCerrado(new Date("2026-12-23T05:59:59Z"))).toBe(false);
    expect(rsvpCerrado(new Date("2026-12-23T06:00:00Z"))).toBe(true);
  });
  it("topes", () => {
    expect(topeAlcanzado({ total: 399, recientes: 119, deEstaIp: 99 })).toBeNull();
    expect(topeAlcanzado({ total: 50, recientes: 0, deEstaIp: 100 })).toBe("muchos");
  });
  it("el formulario tiene un aviso propio para cada cosa, y su JS compila", () => {
    for (const k of ["muchos", "cerrado", "lleno"]) expect(HTML_DE_LA_INVITACION).toMatch(new RegExp(`${k}: '`));
    for (const m of HTML_DE_LA_INVITACION.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Script(m[1])).not.toThrow(); // solo compila, no corre
    expect(readFileSync("src/lib/posada/invitacion.ts", "utf8").match(/`/g)).toHaveLength(2);
  });
});

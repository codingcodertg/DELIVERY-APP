import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claveDeNombre, esRepetida, patronDeNombre, rsvpCerrado, topeAlcanzado, TOPES_DEL_RSVP } from "./rsvp";
import { HTML_DE_LA_INVITACION } from "./invitacion";

// La ruta pública del RSVP con una base de mentira (filas en memoria). Sin red.
const base = vi.hoisted(() => ({
  filas: [] as { nombre: string; asistencia: string; ip_hash: string }[],
  total: null as number | null, // para fingir una tabla enorme
  falla: "" as string,
  limitador: { data: { allowed: true }, error: null } as { data: unknown; error: unknown },
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async () => base.limitador,
    from: () => ({
      select: () => {
        const r = (k: string, count: number) => (base.falla === k ? { count: null, data: null, error: { code: "X", message: "falla" } } : { count, data: null, error: null });
        return Object.assign(Promise.resolve(r("total", base.total ?? base.filas.length)), {
          gte: async () => r("recientes", base.total ?? base.filas.length),
          eq: async (_c: string, h: string) => r("ip", base.filas.filter((f) => f.ip_hash === h).length),
          ilike: (_c: string, p: string) => ({ order: () => ({ limit: async () => {
            if (base.falla === "nombre") return r("nombre", 0);
            const re = new RegExp("^" + p.replace(/_/g, ".") + "$", "iu");
            return { data: base.filas.filter((f) => re.test(f.nombre)).reverse(), error: null };
          } }) }),
        });
      },
      insert: async (f: { nombre: string; asistencia: string; ip_hash: string }) => { base.filas.push(f); return { error: null }; },
    }),
  }),
}));

import { POST } from "@/app/api/posada/rsvp/route";

const IP = "203.0.113.7";
const manda = async (nombre = "Ana Ruiz", asistencia = "si", ip = IP) => {
  const r = await POST(new Request("https://x/api/posada/rsvp", { method: "POST", headers: { "x-real-ip": ip }, body: JSON.stringify({ nombre, asistencia, hp: "" }) }));
  return { status: r.status, cuerpo: (await r.json()) as { ok: boolean; error?: string } };
};
const OK = { status: 200, cuerpo: { ok: true } };
const respuestas = () => base.filas.map((f) => [f.nombre, f.asistencia]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T18:00:00Z") });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:1");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-de-prueba");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  base.filas = [];
  base.total = null;
  base.falla = "";
  base.limitador = { data: { allowed: true }, error: null };
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("POST /api/posada/rsvp", () => {
  it("guarda una confirmación normal; la IP va como HMAC, no en claro ni como hash sin llave", async () => {
    expect(await manda()).toEqual(OK);
    const h = base.filas[0].ip_hash;
    expect(h).toMatch(/^[0-9a-f]{32}$/);
    expect(h).not.toBe(createHash("sha256").update(`posada-2026:${IP}`).digest("hex").slice(0, 32));
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "otra-llave");
    await manda("Luis Mora");
    expect(base.filas[1].ip_hash).not.toBe(h);
  });
  it("al pasar la fiesta: 410 «cerrado» y no guarda", async () => {
    vi.setSystemTime(new Date("2026-12-23T06:00:00Z"));
    expect(await manda()).toEqual({ status: 410, cuerpo: { ok: false, error: "cerrado" } });
    expect(base.filas).toHaveLength(0);
  });
  it("muchas respuestas desde otra IP no bloquean a una IP nueva, ni con el limitador caído", async () => {
    base.limitador = { data: null, error: { code: "caido", message: "x" } };
    for (let i = 0; i < TOPES_DEL_RSVP.porIp; i++) expect(await manda(`Nombre ${i}`, "si", "198.51.100.9")).toEqual(OK);
    expect(await manda("Uno Más", "si", "198.51.100.9")).toEqual({ status: 429, cuerpo: { ok: false, error: "muchos" } });
    expect(base.filas).toHaveLength(TOPES_DEL_RSVP.porIp);
    base.total = 2000; // muchas de muchos sitios: se anota, no se rechaza
    expect(await manda()).toEqual(OK);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("muchas seguidas"));
  });
  it("la misma respuesta otra vez, aun escrita distinto o desde otra IP: contesta igual y no se repite", async () => {
    expect(await manda("José Peña", "si")).toEqual(OK);
    expect(await manda("  JOSE   PENA ", "si", "198.51.100.9")).toEqual(OK);
    expect(respuestas()).toEqual([["José Peña", "si"]]);
  });
  it("otra respuesta con el mismo nombre no pisa la primera: quedan las dos, y volver a cambiar también se guarda", async () => {
    await manda("Ana Ruiz", "si");
    expect(await manda("ana ruiz", "no", "198.51.100.9")).toEqual(OK);
    expect(await manda("Ana Ruiz", "si")).toEqual(OK);
    expect(respuestas()).toEqual([["Ana Ruiz", "si"], ["ana ruiz", "no"], ["Ana Ruiz", "si"]]);
  });
  it("si no se puede comprobar: 503 y no guarda; si solo falla la señal de volumen, guarda", async () => {
    for (const k of ["total", "ip", "nombre"]) {
      base.falla = k;
      expect(await manda()).toEqual({ status: 503, cuerpo: { ok: false, error: "no-disponible" } });
    }
    expect(base.filas).toHaveLength(0);
    base.falla = "recientes";
    expect(await manda()).toEqual(OK);
  });
});

describe("cierre, topes y avisos del formulario", () => {
  it("cierra a medianoche de Texas del 22 al 23", () => {
    expect(rsvpCerrado(new Date("2026-12-23T05:59:59Z"))).toBe(false);
    expect(rsvpCerrado(new Date("2026-12-23T06:00:00Z"))).toBe(true);
  });
  it("topes: por conexión, y un techo muy por encima de los invitados", () => {
    expect(topeAlcanzado({ total: 4999, deEstaIp: 99 })).toBeNull();
    expect(topeAlcanzado({ total: 50, deEstaIp: 100 })).toBe("muchos");
    expect(topeAlcanzado({ total: 5000, deEstaIp: 0 })).toBe("lleno");
  });
  it("nombres: misma clave con otros acentos y mayúsculas; el patrón trae de más y decide la clave", () => {
    expect(claveDeNombre(" JOSÉ  Núñez")).toBe("jose nunez");
    expect(patronDeNombre("José%*")).toBe("j_s___");
    expect(esRepetida([{ nombre: "Jasa", asistencia: "si" }], "José", "si")).toBe(false);
  });
  it("el formulario tiene un aviso propio para cada cosa, y su JS compila", () => {
    for (const k of ["muchos", "cerrado", "lleno"]) expect(HTML_DE_LA_INVITACION).toMatch(new RegExp(`${k}: '`));
    for (const m of HTML_DE_LA_INVITACION.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Script(m[1])).not.toThrow(); // solo compila, no corre
    expect(readFileSync("src/lib/posada/invitacion.ts", "utf8").match(/`/g)).toHaveLength(2);
  });
});

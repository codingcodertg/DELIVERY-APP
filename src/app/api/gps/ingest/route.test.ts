import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /api/gps/ingest: la APK 15 manda un LOTE cada ~45 s; la APK 14 y anteriores, puntos sueltos dentro de { fixes: [..] }.
// Todo termina en UNA sola inserción en driver_locations.

const insert = vi.fn();
let perfil: { data: unknown; error: unknown } = { data: { left_at: null }, error: null };
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (tabla: string) => {
      if (tabla === "profiles") return { select: () => ({ eq: () => ({ maybeSingle: async () => perfil }) }) };
      // Con turno abierto desde las 8 AM: fuera de un turno no se guarda nada (formas-y-turno.test.ts), y estas pruebas no van de eso.
      const turnos = { data: [{ started_at: "2026-12-16T14:00:00Z", ended_at: null, note: null }], error: null };
      if (tabla === "driver_shifts") return { select: () => ({ eq: () => ({ or: () => ({ order: () => ({ limit: async () => turnos }) }) }) }) };
      return { insert };
    },
  }),
}));

import { POST } from "./route";
import { firmaLlaveDeGps } from "@/lib/gps-token";

const SECRETO = "secreto-de-prueba";
const env = { ...process.env };
beforeEach(() => {
  // Hora fija, mediodía en Texas: de las 7 PM a medianoche la ingesta no guarda nada, y estas pruebas no van de eso.
  vi.useFakeTimers(); vi.setSystemTime(Date.parse("2026-12-16T18:00:00Z"));
  process.env.GPS_TOKEN_SECRET = SECRETO;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "svc";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  insert.mockReset();
  insert.mockResolvedValue({ error: null });
  perfil = { data: { left_at: null }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { process.env = { ...env }; vi.useRealTimers(); vi.restoreAllMocks(); });

const llave = () => firmaLlaveDeGps("chofer-1", Date.now(), SECRETO).token;
const punto = (i: number) => ({
  lat: 26.1 + i / 1000, lng: -98.2, accuracy_m: 8, speed_mps: 10, heading: 90, battery_pct: 77,
  recorded_at: new Date(Date.now() - (60 - i) * 1000).toISOString(),
});
const pide = (body: unknown, token: string | null = llave()) =>
  POST(new Request("http://x/api/gps/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }));

describe("POST /api/gps/ingest", () => {
  it("un lote de N puntos → UNA inserción con N filas", async () => {
    const r = await pide({ fixes: Array.from({ length: 12 }, (_, i) => punto(i)) });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, n: 12 });
    expect(insert).toHaveBeenCalledTimes(1);
    const filas = insert.mock.calls[0][0];
    expect(filas).toHaveLength(12);
    expect(filas[0]).toMatchObject({ driver_id: "chofer-1", lat: 26.1, lng: -98.2, battery_pct: 77 });
  });

  it("compatibilidad APK 14: un punto suelto en { fixes: [p] }", async () => {
    const r = await pide({ fixes: [punto(1)] });
    expect(await r.json()).toEqual({ ok: true, n: 1 });
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it("acepta también un arreglo pelado y un punto sin envoltura", async () => {
    expect(await (await pide([punto(1), punto(2)])).json()).toEqual({ ok: true, n: 2 });
    expect(await (await pide(punto(3))).json()).toEqual({ ok: true, n: 1 });
    expect(insert).toHaveBeenCalledTimes(2);
  });

  it("salta basura dentro del lote sin reventar (antes daba 500 y la app reintentaba sin fin)", async () => {
    const r = await pide({ fixes: [null, 5, "x", [], { lat: 999, lng: 0 }, punto(1)] });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, n: 1 });
  });

  it("lote vacío o sin puntos válidos → 200 sin insertar", async () => {
    expect(await (await pide({ fixes: [] })).json()).toEqual({ ok: true, n: 0 });
    expect(await (await pide({})).json()).toEqual({ ok: true, n: 0 });
    expect(insert).not.toHaveBeenCalled();
  });

  it("no pasa de MAX_POR_ENVIO (500) puntos por envío", async () => {
    await pide({ fixes: Array.from({ length: 600 }, () => punto(1)) });
    expect(insert.mock.calls[0][0]).toHaveLength(500);
  });

  it("401 sin llave, con llave mala, o con chofer dado de baja", async () => {
    expect((await pide({ fixes: [punto(1)] }, null)).status).toBe(401);
    expect((await pide({ fixes: [punto(1)] }, "basura.basura")).status).toBe(401);
    perfil = { data: { left_at: "2026-12-01T00:00:00Z" }, error: null };
    expect((await pide({ fixes: [punto(1)] })).status).toBe(401);
    perfil = { data: null, error: null };
    expect((await pide({ fixes: [punto(1)] })).status).toBe(401);
    expect(insert).not.toHaveBeenCalled();
  });

  it("JSON malo → 400", async () => {
    expect((await pide("{no es json")).status).toBe(400);
  });

  it("falla de la base → 503 (la app reintenta el lote)", async () => {
    insert.mockResolvedValue({ error: { message: "boom" } });
    expect((await pide({ fixes: [punto(1)] })).status).toBe(503);
    perfil = { data: null, error: { message: "boom" } };
    expect((await pide({ fixes: [punto(1)] })).status).toBe(503);
  });
});

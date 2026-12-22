import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /api/gps/ingest: las formas de envío que hay en la calle, y el turno que ya terminó. Todo con valores inventados.

const insert = vi.fn();
type R = { data: unknown; error: unknown };
let turno: R, cargas: R;
const consultas: string[] = [];
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (tabla: string) => {
      consultas.push(tabla);
      if (tabla === "driver_locations") return { insert };
      const r = () => (tabla === "profiles" ? { data: { left_at: null, full_name: "Chofer Uno" }, error: null } : tabla === "driver_shifts" ? turno : cargas);
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "or"]) q[m] = () => q;
      q.limit = () => (tabla === "deliveries" ? Promise.resolve(r()) : q);
      q.maybeSingle = async () => r();
      return q;
    },
  }),
}));

import { POST } from "./route";
import { firmaLlaveDeGps } from "@/lib/gps-token";

const SECRETO = "secreto-de-prueba";
const env = { ...process.env };
/** 03:00 del 16 de diciembre en Texas. */
const NOCHE = Date.parse("2026-12-16T09:00:00Z");
let n = 0, chofer = "";
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOCHE);
  process.env.GPS_TOKEN_SECRET = SECRETO; process.env.SUPABASE_SERVICE_ROLE_KEY = "svc"; process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  insert.mockReset(); insert.mockResolvedValue({ error: null });
  consultas.length = 0; chofer = `chofer-${++n}`; // el recuerdo del turno es por chofer
  turno = { data: { started_at: "2026-12-16T08:00:00Z", note: "auto: carga" }, error: null };
  cargas = { data: [], error: null };
});
afterEach(() => { process.env = { ...env }; vi.useRealTimers(); });

const p = (haceS: number, extra: Record<string, unknown> = {}) => ({ lat: 26.1, lng: -98.2, accuracy_m: 8.5, battery_pct: 77, recorded_at: new Date(Date.now() - haceS * 1000).toISOString(), ...extra });
const manda = async (body: unknown) => {
  const r = await POST(new Request("http://x/api/gps/ingest", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${firmaLlaveDeGps(chofer, Date.now(), SECRETO).token}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};

describe("las formas que hay en los teléfonos", () => {
  it("APK 7-14: un punto por envío; parado, sin velocidad ni rumbo", async () => {
    expect((await manda({ fixes: [p(1)] })).body).toEqual({ ok: true, n: 1 });
    expect(insert.mock.calls[0][0][0]).toMatchObject({ driver_id: chofer, speed_mps: null, heading: null, accuracy_m: 8.5, battery_pct: 77 });
  });
  it("APK 7-14 al volver la señal: la cola en lotes de 200, vieja, con su hora de captura", async () => {
    const cola = Array.from({ length: 200 }, (_, i) => p(3000 - i * 5, { speed_mps: 12.5, heading: 270 }));
    expect((await manda({ fixes: cola })).body).toEqual({ ok: true, n: 200 });
    expect(insert.mock.calls[0][0].map((f: { recorded_at: string }) => f.recorded_at)).toEqual(cola.map((f) => f.recorded_at));
  });
  it("PR 1192 y Play 17: el lote de ~45 s, el arreglo pelado y el punto suelto", async () => {
    expect((await manda({ fixes: Array.from({ length: 9 }, (_, i) => p(45 - i * 5)) })).body).toEqual({ ok: true, n: 9 });
    expect((await manda([p(2), p(1)])).body).toEqual({ ok: true, n: 2 });
    expect((await manda(p(1))).body).toEqual({ ok: true, n: 1 });
  });
  it("puntos desordenados: entran todos, cada uno con su hora", async () => {
    expect((await manda({ fixes: [p(5), p(60), p(30)] })).body.n).toBe(3);
  });
});

describe("el turno automático que ya terminó no se rastrea", () => {
  const deAyer = { data: { started_at: "2026-12-15T15:00:00Z", note: "auto: carga" }, error: null };
  it("abierto desde ayer y sin carga vigente: contesta 200 y no guarda", async () => {
    turno = deAyer;
    expect(await manda({ fixes: [p(1)] })).toEqual({ status: 200, body: { ok: true, n: 0, fuera_de_turno: true } });
    expect(insert).not.toHaveBeenCalled();
  });
  it("una orden olvidada con fecha pasada no lo mantiene vivo; una de hoy, sí", async () => {
    turno = deAyer;
    cargas = { data: [{ assigned_driver: "Chofer Uno", stage: "picked_up", delivery_date: "2026-12-12" }], error: null };
    expect((await manda({ fixes: [p(1)] })).body.n).toBe(0);
    vi.setSystemTime(NOCHE + 16_000); // el «sí» se recuerda 15 s
    cargas = { data: [{ assigned_driver: "Chofer Uno ", stage: "picked_up", delivery_date: "2026-12-16" }], error: null };
    expect((await manda({ fixes: [p(1)] })).body).toEqual({ ok: true, n: 1 });
  });
  it("la cola de ayer que esperaba señal se guarda; solo se tira lo de hoy", async () => {
    turno = deAyer;
    expect((await manda({ fixes: [p(8 * 3600), p(1)] })).body).toEqual({ ok: true, n: 1 });
  });
  it("turno a mano, turno de hoy o sin turno: se guarda", async () => {
    for (const data of [{ started_at: "2026-12-15T15:00:00Z", note: null }, { started_at: "2026-12-16T07:00:00Z", note: "auto: carga" }, null]) {
      chofer = `chofer-${++n}`; turno = { data, error: null };
      expect((await manda({ fixes: [p(1)] })).body).toEqual({ ok: true, n: 1 });
    }
  });
  it("si no se puede leer el turno o las cargas, el punto NO se pierde", async () => {
    turno = { data: null, error: { message: "boom" } };
    expect((await manda({ fixes: [p(1)] })).body.n).toBe(1);
    turno = deAyer; cargas = { data: null, error: { message: "boom" } };
    expect((await manda({ fixes: [p(1)] })).body.n).toBe(1);
  });
  it("la APK 14 manda punto a punto: el turno se lee una vez por minuto, no en cada envío", async () => {
    for (let i = 0; i < 10; i++) { vi.setSystemTime(NOCHE + i * 5000); await manda({ fixes: [p(1)] }); }
    expect(consultas.filter((t) => t === "driver_shifts")).toHaveLength(1);
    expect(insert).toHaveBeenCalledTimes(10);
  });
});

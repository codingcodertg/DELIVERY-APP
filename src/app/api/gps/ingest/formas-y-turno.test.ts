import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /api/gps/ingest: las formas de envío que hay en la calle, y el turno que ya terminó. Todo con valores inventados.

const insert = vi.fn();
type R = { data: unknown; error: unknown };
let turno: R, trabajo: R, base: R, basesDelDia: R, guardados: R;
/** Inventadas: una por grado y medio, para que no se confundan. */
const TIENDAS = [{ name: "Tienda Uno", lat: 30, lng: -90 }, { name: "Tienda Dos", lat: 31.5, lng: -90 }];
const consultas: string[] = [];
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (tabla: string) => {
      consultas.push(tabla);
      const r = (): R => ({
        profiles: { data: { left_at: null, full_name: "Chofer Uno", store: null }, error: null }, driver_shifts: turno.data && !Array.isArray(turno.data) ? { data: [turno.data], error: null } : turno, deliveries: trabajo,
        driver_settings: base, settings: { data: { stores: TIENDAS }, error: null }, driver_day_bases: basesDelDia, driver_locations: guardados,
      })[tabla]!;
      const q: Record<string, unknown> = { insert };
      for (const m of ["select", "eq", "is", "or", "gte", "lt", "order", "limit"]) q[m] = () => q;
      q.maybeSingle = async () => r();
      q.then = (si: (x: R) => unknown, no: (e: unknown) => unknown) => Promise.resolve(r()).then(si, no);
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
  trabajo = { data: [], error: null }; guardados = { data: [], error: null };
  base = { data: { base_store: "Tienda Uno", returns_to_base: true }, error: null }; basesDelDia = { data: [], error: null };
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

describe("un turno de otro día no se rastrea hoy", () => {
  const deAyer = { data: { started_at: "2026-12-15T15:00:00Z", note: "auto: carga" }, error: null };
  it("automático, abierto desde ayer: contesta 200 y no guarda", async () => {
    turno = deAyer;
    expect(await manda({ fixes: [p(1)] })).toEqual({ status: 200, body: { ok: true, n: 0, fuera_de_turno: true } });
    expect(insert).not.toHaveBeenCalled();
  });
  it("ni con carga de hoy arriba: vuelve cuando la app lo cierra y abre el de hoy", async () => {
    turno = deAyer; trabajo = { data: [{ id: "o1" }], error: null };
    expect((await manda({ fixes: [p(1)] })).body.n).toBe(0);
    expect(consultas).not.toContain("deliveries");
    vi.setSystemTime(NOCHE + 16_000); // el «sí» se recuerda 15 s
    turno = { data: { started_at: "2026-12-16T09:00:10Z", note: "auto: carga" }, error: null };
    expect((await manda({ fixes: [p(1)] })).body).toEqual({ ok: true, n: 1 });
  });
  it("a mano, abierto desde ayer: apagado hasta la primera orden de hoy", async () => {
    turno = { data: { started_at: "2026-12-15T15:00:00Z", note: null }, error: null };
    expect((await manda({ fixes: [p(1)] })).body).toEqual({ ok: true, n: 0, fuera_de_turno: true });
    vi.setSystemTime(NOCHE + 16_000);
    trabajo = { data: [{ id: "o1" }], error: null };
    expect((await manda({ fixes: [p(1)] })).body).toEqual({ ok: true, n: 1 });
  });
  it("la cola de ayer que esperaba señal se guarda; solo se tira lo de hoy", async () => {
    turno = deAyer;
    expect((await manda({ fixes: [p(9 * 3600), p(1)] })).body).toEqual({ ok: true, n: 1 });
  });
  it("turno de hoy, a mano o automático: se guarda", async () => {
    for (const data of [{ started_at: "2026-12-16T07:00:00Z", note: null }, { started_at: "2026-12-16T07:00:00Z", note: "auto: carga" }]) {
      chofer = `chofer-${++n}`; turno = { data, error: null };
      expect((await manda({ fixes: [p(1)] })).body).toEqual({ ok: true, n: 1 });
    }
  });
  it("si no se puede leer el turno o las órdenes, el punto NO se pierde", async () => {
    turno = { data: null, error: { message: "boom" } };
    expect((await manda({ fixes: [p(1)] })).body.n).toBe(1);
    turno = { data: { started_at: "2026-12-15T15:00:00Z", note: null }, error: null }; trabajo = { data: null, error: { message: "boom" } };
    expect((await manda({ fixes: [p(1)] })).body.n).toBe(1);
  });
  it("la APK 14 manda punto a punto: el turno se lee una vez por minuto, no en cada envío", async () => {
    for (let i = 0; i < 10; i++) { vi.setSystemTime(NOCHE + i * 5000); await manda({ fixes: [p(1)] }); }
    expect(consultas.filter((t) => t === "driver_shifts")).toHaveLength(1);
    expect(insert).toHaveBeenCalledTimes(10);
  });
});

describe("nunca fuera del turno: se guarda lo CAPTURADO dentro de uno, suba cuando suba", () => {
  // Son las 03:00. La llave sigue valiendo (18 h) y el turno se cerró a las 02:50 desde otro aparato.
  const t = (haceS: number) => new Date(NOCHE - haceS * 1000).toISOString();
  const cerrado = { started_at: t(7200), ended_at: t(600), note: null }, FUERA = { status: 200, body: { ok: true, n: 0, fuera_de_turno: true } };
  it("sin turno abierto, en las tres formas de envío: 200 (el teléfono vacía su cola) y nada guardado", async () => {
    for (const data of [[], [cerrado]]) for (const cuerpo of [{ fixes: [p(1)] }, { fixes: [p(45), p(1)] }, [p(2), p(1)], p(1)]) {
      chofer = `chofer-${++n}`; turno = { data, error: null };
      expect(await manda(cuerpo)).toEqual(FUERA);
    }
    expect(insert).not.toHaveBeenCalled();
  });
  it("la cola que sube con el turno ya cerrado: entra lo de dentro y se tira lo de después, en las tres formas", async () => {
    turno = { data: [cerrado], error: null };
    expect((await manda({ fixes: [p(3000), p(600), p(599), p(1)] })).body).toEqual({ ok: true, n: 2 });
    expect((await manda([p(1200), p(300)])).body).toEqual({ ok: true, n: 1 });
    expect((await manda(p(1200))).body).toEqual({ ok: true, n: 1 });
  });
  it("entre dos turnos, y antes de la entrada (con un minuto de margen), no", async () => {
    turno = { data: [{ started_at: t(300), ended_at: null, note: null }, cerrado], error: null };
    expect((await manda({ fixes: [p(700), p(500), p(361), p(360), p(1)] })).body).toEqual({ ok: true, n: 3 });
  });
  it("solo un fallo de la base deja pasar: el punto no se pierde, y el fallo no se recuerda", async () => {
    turno = { data: null, error: { message: "boom" } };
    expect((await manda({ fixes: [p(1)] })).body.n).toBe(1);
    turno = { data: [], error: null };
    expect(await manda({ fixes: [p(1)] })).toEqual(FUERA);
  });
  it("sin turno, lo recuerda 15 s: no se pierde el arranque del siguiente", async () => {
    turno = { data: [], error: null };
    for (let i = 0; i < 3; i++) { vi.setSystemTime(NOCHE + i * 5000); await manda({ fixes: [p(1)] }); }
    expect(consultas.filter((x) => x === "driver_shifts")).toHaveLength(1);
    vi.setSystemTime(NOCHE + 16_000); turno = { data: [{ started_at: t(0), ended_at: null, note: null }], error: null };
    expect((await manda({ fixes: [p(1)] })).body.n).toBe(1);
  });
});

describe("el corte: 7 PM, o su tienda desde las 6, hasta el día siguiente", () => {
  /** «HH:MM» de Texas del 15 de diciembre → ms (las 6 PM son las 00:00Z del 16). */
  const h = (hhmm: string) => { const [a, b] = hhmm.split(":").map(Number); return Date.parse("2026-12-16T00:00:00Z") + ((a - 18) * 60 + b) * 60_000; };
  const en = (hhmm: string, lat = 30.05) => ({ lat, lng: -90, accuracy_m: 8, recorded_at: new Date(h(hhmm)).toISOString() });
  const horas = () => insert.mock.calls.flatMap((c) => c[0].map((x: { recorded_at: string }) => x.recorded_at));
  const iso = (...hh: string[]) => hh.map((x) => new Date(h(x)).toISOString());
  beforeEach(() => { turno = { data: { started_at: iso("08:00")[0], note: "auto: carga" }, error: null }; });
  const alas = (hhmm: string) => vi.setSystemTime(h(hhmm));
  const APAGADO = { ok: true, n: 0, fuera_de_turno: true, corte: "2026-12-15" };

  it("después de las 7, en las tres formas de envío: 200, nada guardado y NINGUNA lectura de la base", async () => {
    alas("20:30");
    for (const cuerpo of [{ fixes: [en("20:30")] }, { fixes: [en("20:28"), en("20:29")] }, [en("20:29")], en("20:30")]) expect(await manda(cuerpo)).toEqual({ status: 200, body: APAGADO });
    expect(insert).not.toHaveBeenCalled();
    expect(consultas).toEqual([]);
  });
  it("lote mezclado que sube tarde: se guarda lo de antes de las 7 y se tira lo demás", async () => {
    alas("21:00");
    expect(await manda({ fixes: [en("17:59"), en("18:59"), en("19:00"), en("20:45")] })).toEqual({ status: 200, body: { ok: true, n: 2, corte: "2026-12-15" } });
    expect(horas()).toEqual(iso("17:59", "18:59"));
  });
  it("la cola del día anterior que sube por la mañana: igual, por su hora de captura", async () => {
    turno = { data: [{ started_at: "2026-12-16T14:00:00Z", ended_at: null, note: "auto: carga" }, { started_at: iso("08:00")[0], ended_at: iso("19:00")[0], note: "auto: carga" }], error: null };
    vi.setSystemTime(Date.parse("2026-12-16T15:00:00Z"));
    expect((await manda({ fixes: [en("16:00"), en("22:00"), p(1)] })).body).toEqual({ ok: true, n: 2 });
  });
  it("la base falla con un lote mezclado: 503, la app lo guarda entero y al reintentar entra lo de antes", async () => {
    alas("21:00");
    insert.mockResolvedValueOnce({ error: { message: "boom" } });
    const lote = { fixes: [en("18:30"), en("20:00")] };
    expect((await manda(lote)).status).toBe(503);
    expect((await manda(lote)).body).toMatchObject({ ok: true, n: 1 });
  });
  it("llega a su tienda a las 6:20, punto a punto (APK 14): a los 2 minutos deja de guardar, y no vuelve al salir", async () => {
    const r: number[] = [];
    insert.mockImplementation(async (filas: unknown[]) => { guardados = { data: [...(guardados.data as unknown[]), ...filas], error: null }; return { error: null }; });
    for (const [hora, lat] of [["18:15", 30.05], ["18:20", 30], ["18:21", 30], ["18:22", 30], ["18:23", 30], ["18:40", 30.05], ["18:55", 30.05]] as const) {
      alas(hora);
      const x = await manda({ fixes: [en(hora, lat)] });
      expect(x.status).toBe(200);
      r.push(x.body.n);
    }
    expect(r).toEqual([1, 1, 1, 1, 0, 0, 0]);
  });
  it("en lote (Play 17): guarda hasta la llegada y tira el resto del mismo lote", async () => {
    alas("18:31");
    expect((await manda({ fixes: [en("18:10"), en("18:20", 30), en("18:21", 30), en("18:22", 30), en("18:30", 30)] })).body).toEqual({ ok: true, n: 4, corte: "2026-12-15" });
  });
  it("otro proceso del servidor llega a lo mismo con lo guardado en la base", async () => {
    guardados = { data: [en("18:20", 30), en("18:21", 30), en("18:22", 30)], error: null };
    alas("18:50");
    expect((await manda({ fixes: [en("18:50")] })).body).toEqual(APAGADO);
  });
  it("la tienda de OTRO no apaga; la elegida para terminar ese día, sí; sin base o sin poder leerla, solo las 7", async () => {
    const lote = (lat: number) => ({ fixes: [en("18:20", lat), en("18:21", lat), en("18:22", lat), en("18:30", lat)] });
    alas("18:31");
    expect((await manda(lote(31.5))).body).toEqual({ ok: true, n: 4 });
    chofer = `chofer-${++n}`; basesDelDia = { data: [{ plan_date: "2026-12-15", driver_id: chofer, start_store: null, end_store: "Tienda Dos" }], error: null };
    expect((await manda(lote(31.5))).body.n).toBe(3);
    for (const b of [{ data: null, error: null }, { data: null, error: { message: "boom" } }]) {
      chofer = `chofer-${++n}`; base = b;
      expect((await manda(lote(30))).body).toEqual({ ok: true, n: 4 });
    }
  });
  it("de día no lee nada de esto; de 6 a 7, la tienda y los puntos se leen una vez cada rato, no en cada envío", async () => {
    alas("15:00"); await manda({ fixes: [en("15:00")] });
    expect(consultas).not.toContain("driver_settings");
    for (let i = 0; i < 5; i++) { vi.setSystemTime(h("18:10") + i * 5000); await manda({ fixes: [{ ...en("18:10"), recorded_at: new Date(Date.now()).toISOString() }] }); }
    expect(consultas.filter((t) => t === "driver_settings")).toHaveLength(1);
    // driver_locations: 6 inserciones y 1 lectura.
    expect(consultas.filter((t) => t === "driver_locations")).toHaveLength(7);
  });
});

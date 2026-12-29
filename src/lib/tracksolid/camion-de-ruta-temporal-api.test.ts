import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { shiftDateISO, todayISO } from "@/lib/utils";

/**
 * El camión de una ruta temporal (472) por /api/tracksolid/assignments. La «base» es una tabla en memoria que filtra y borra
 * de verdad, para mirar cómo QUEDA y no qué se llamó. Sin red.
 */
const T1 = "111111111111111", T2 = "222222222222222", T3 = "333333333333333";
const ANA = "aaaaaaaa-0000-4000-8000-000000000001", LUIS = "aaaaaaaa-0000-4000-8000-000000000002";
const HOY = todayISO(), AYER = shiftDateISO(HOY, -1), MANANA = shiftDateISO(HOY, 1);
const CHOFERES = "truck_day_assignments", RUTAS = "truck_day_route_assignments";
type Fila = Record<string, unknown>;

let perfil: Fila = {};
let tablas: Record<string, Fila[]> = {};
let faltan: string[] = [];
let errorAlEscribir: string | null = null;

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: perfil, error: null }) }) }) }),
}) }));

const LLAVE: Record<string, string[]> = { [CHOFERES]: ["day", "driver_id"], [RUTAS]: ["day", "route"] };
function base() {
  return { from: (tabla: string) => {
    const filtros: ((f: Fila) => boolean)[] = [];
    let op = "select", dato: Fila = {}, uno = false;
    const fin = async () => {
      if (faltan.includes(tabla)) return { data: null, error: { code: "PGRST205" } };
      const filas = (tablas[tabla] ??= []);
      const pasa = (f: Fila) => filtros.every((g) => g(f));
      if (op !== "select" && errorAlEscribir) return { data: null, error: { code: errorAlEscribir } };
      if (op === "delete") tablas[tabla] = filas.filter((f) => !pasa(f));
      if (op === "update") tablas[tabla] = filas.map((f) => (pasa(f) ? { ...f, ...dato } : f));
      if (op === "upsert") tablas[tabla] = [...filas.filter((f) => !LLAVE[tabla].every((k) => f[k] === dato[k])), dato];
      const r = filas.filter(pasa);
      return { data: op !== "select" ? null : uno ? r[0] ?? null : r, error: null };
    };
    const q: Record<string, unknown> = {};
    Object.assign(q, {
      select: () => q, is: () => q, or: () => q,
      eq: (k: string, v: unknown) => { filtros.push((f) => !(k in f) || f[k] === v); return q; },
      in: (k: string, v: unknown[]) => { filtros.push((f) => v.includes(f[k])); return q; },
      gte: (k: string, v: string) => { filtros.push((f) => String(f[k]) >= v); return q; },
      lte: (k: string, v: string) => { filtros.push((f) => String(f[k]) <= v); return q; },
      maybeSingle: () => { uno = true; return fin(); },
      delete: () => { op = "delete"; return q; }, update: (d: Fila) => { op = "update"; dato = d; return q; }, upsert: (d: Fila) => { op = "upsert"; dato = d; return q; },
      then: (ok: (v: unknown) => unknown, mal?: (e: unknown) => unknown) => fin().then(ok, mal),
    });
    return q;
  } };
}
vi.mock("@supabase/supabase-js", () => ({ createClient: () => base() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => base() }));
const historial = vi.hoisted(() => ({ pedidos: [] as { imei: string; choferId?: string; driverId?: string }[] }));
vi.mock("@/lib/tracksolid/historial", async (o) => ({ ...(await o<typeof import("./historial")>()), historialDeCamiones: async (_d: unknown, pedidos: never[]) => { historial.pedidos = pedidos; return { dias: new Map(), pendientes: 0, conCache: true }; } }));

import { GET, POST, PUT } from "@/app/api/tracksolid/assignments/route";
import { conLlaveDeServicio } from "@/lib/reportes-choferes/carga";
import { rastrosDelDia } from "./rastro-en-mapa-servicio";

const camion = (imei: string, nombre: string) => ({ imei, nombre, lat: 26.1, lng: -98.2, velocidadKmh: 0, posicionEn: new Date().toISOString(), contactoEn: new Date().toISOString(), encendido: true });
const manda = (f: typeof PUT, method: string, cuerpo: unknown) => f(new Request("http://x/api/tracksolid/assignments", { method, body: JSON.stringify(cuerpo) }));
const lee = async (q: string) => (await GET(new Request("http://x/api/tracksolid/assignments?" + q))).json();
const queda = (tabla: string) => (tablas[tabla] ?? []).map((f) => [f.day, f.route ?? f.driver_id, f.imei]).sort();

beforeEach(() => {
  perfil = { role: "logistics", permissions: [], module_access: ["deliveries"] };
  faltan = []; errorAlEscribir = null; historial.pedidos = [];
  tablas = {
    tracksolid_state: [{ access_token: "tok", refresh_token: "r", token_expires_at: new Date(Date.now() + 3600_000).toISOString(), positions: [camion(T1, "EDINBURG"), camion(T2, "MCALLEN"), camion(T3, "PHARR")], positions_at: new Date().toISOString() }],
    tracksolid_devices: [{ imei: T1, driver_id: ANA, device_name: "EDINBURG" }, { imei: T2, driver_id: LUIS, device_name: "MCALLEN" }],
    profiles: [{ id: ANA, full_name: "Ana" }, { id: LUIS, full_name: "Luis" }],
    driver_shifts: [{ driver_id: ANA }, { driver_id: LUIS }],
    settings: [{ route_buckets: ["Route 2", "Route 3", "Luis"] }],
    [CHOFERES]: [], [RUTAS]: [],
  };
  for (const [k, v] of Object.entries({ TRACKSOLID_APP_KEY: "k", TRACKSOLID_APP_SECRET: "s", TRACKSOLID_ACCOUNT: "a", TRACKSOLID_PASSWORD_MD5: "m", NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "srv" })) vi.stubEnv(k, v);
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("la suite no sale a la red"); }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("PUT con una ruta temporal", () => {
  it("un camión libre: una fila en la 472, y ninguna en la 261", async () => {
    expect((await manda(PUT, "PUT", { date: HOY, route: "Route 2", imei: T3 })).status).toBe(200);
    expect(queda(RUTAS)).toEqual([[HOY, "Route 2", T3]]);
    expect(tablas[RUTAS][0]).toMatchObject({ updated_by: "u1" });
    expect(queda(CHOFERES)).toEqual([]);
  });
  it("el de un chofer: 409 con quién y sin escribir; con swap, el chofer sale sin camión", async () => {
    const r = await manda(PUT, "PUT", { date: HOY, route: "Route 2", imei: T1 });
    expect(r.status).toBe(409);
    expect((await r.json()).conflict).toEqual({ driverId: ANA, driver: "Ana", imei: T1, truck: "EDINBURG", inReturn: null });
    expect(queda(RUTAS)).toEqual([]);
    expect((await manda(PUT, "PUT", { date: HOY, route: "Route 2", imei: T1, swap: true })).status).toBe(200);
    expect([queda(RUTAS), queda(CHOFERES)]).toEqual([[[HOY, "Route 2", T1]], [[HOY, ANA, null]]]);
  });
  it("un chofer pide el que lleva la ruta: 409 con el nombre de la ruta; con swap se intercambian", async () => {
    tablas[RUTAS] = [{ day: HOY, route: "Route 2", imei: T3 }];
    const r = await manda(PUT, "PUT", { date: HOY, driver_id: ANA, imei: T3 });
    expect((await r.json()).conflict).toMatchObject({ driverId: "route:Route 2", driver: "Route 2", inReturn: "EDINBURG" });
    expect((await manda(PUT, "PUT", { date: HOY, driver_id: ANA, imei: T3, swap: true })).status).toBe(200);
    expect([queda(RUTAS), queda(CHOFERES)]).toEqual([[[HOY, "Route 2", T1]], [[HOY, ANA, T3]]]);
  });
  it("una ruta que no existe, o el nombre de un chofer: 400; sin route_plan: 403; carrera en la base: 409", async () => {
    for (const route of ["Route 9", "Luis"]) expect((await manda(PUT, "PUT", { date: HOY, route, imei: T3 })).status).toBe(400);
    errorAlEscribir = "23505";
    expect((await manda(PUT, "PUT", { date: HOY, route: "Route 2", imei: T3 })).status).toBe(409);
    perfil = { ...perfil, role: "sales" };
    expect((await manda(PUT, "PUT", { date: HOY, route: "Route 2", imei: T3 })).status).toBe(403);
    expect((await manda(POST, "POST", { action: "release_route", route: "Route 2", date: HOY })).status).toBe(403);
    expect(queda(RUTAS)).toEqual([]);
  });
});

describe("POST: el camión sigue a la ruta o se suelta", () => {
  beforeEach(() => { tablas[RUTAS] = [{ day: AYER, route: "Route 2", imei: T3 }, { day: HOY, route: "Route 2", imei: T3 }, { day: MANANA, route: "Route 2", imei: T2 }, { day: HOY, route: "Route 3", imei: T1 }]; });
  it("renombrada: todas sus fechas, y los restos de un nombre reusado no estorban", async () => {
    tablas.settings = [{ route_buckets: ["Juan", "Route 3"] }];
    tablas[RUTAS].push({ day: AYER, route: "Juan", imei: T1 });
    expect((await manda(POST, "POST", { action: "rename_route", from: "Route 2", to: "Juan" })).status).toBe(200);
    expect(queda(RUTAS)).toEqual([[AYER, "Juan", T3], [HOY, "Juan", T3], [HOY, "Route 3", T1], [MANANA, "Juan", T2]].sort());
  });
  it("si la lista de rutas no se guardó con el nombre nuevo: 409 y no se mueve", async () => {
    const antes = queda(RUTAS);
    expect((await manda(POST, "POST", { action: "rename_route", from: "Route 2", to: "Juan" })).status).toBe(409);
    expect(queda(RUTAS)).toEqual(antes);
  });
  it("vaciada pero viva en otras fechas: solo ese día", async () => {
    expect((await manda(POST, "POST", { action: "release_route", route: "Route 2", date: HOY })).status).toBe(200);
    expect(queda(RUTAS)).toEqual([[AYER, "Route 2", T3], [HOY, "Route 3", T1], [MANANA, "Route 2", T2]].sort());
  });
  it("quitada o entregada: hoy y lo que viene; lo pasado se queda, que dice quién llevó el camión", async () => {
    tablas.settings = [{ route_buckets: ["Route 3"] }];
    expect((await manda(POST, "POST", { action: "release_route", route: "Route 2", date: HOY })).status).toBe(200);
    expect(queda(RUTAS)).toEqual([[AYER, "Route 2", T3], [HOY, "Route 3", T1]].sort());
  });
});

describe("GET y los demás lectores", () => {
  beforeEach(() => { tablas[RUTAS] = [{ day: HOY, route: "Route 2", imei: T1 }]; });
  it("la ruta sale con su camión, su chofer habitual sin él, y NUNCA con posición", async () => {
    const j = await lee("date=" + HOY + "&live=1");
    expect(j).toMatchObject({ canAssign: true, canAssignRoutes: true });
    expect(j.assignments.map((a: Fila) => [a.driverId, a.driver, a.truck])).toEqual([["route:Route 2", "Route 2", "EDINBURG"], [LUIS, "Luis", "MCALLEN"]]);
    expect(j.positions.map((p: Fila) => p.driverId)).toEqual([LUIS]);
  });
  it("un chofer no ve el de la ruta, y quien no planifica no puede cambiarlo", async () => {
    usuarioChofer();
    const j = await lee("date=" + HOY + "&live=1");
    expect(j.assignments).toEqual([]);
    expect(j.canAssignRoutes).toBe(false);
  });
  it("los rastros del mapa no piden el camión de la ruta", async () => {
    await rastrosDelDia({ db: base() as unknown as SupabaseClient, config: {} as never, almacen: {} as never, historial: null, fetch: vi.fn() as never, zona: "America/Chicago", memoria: { leidos: new Map(), enCurso: new Map() } }, HOY);
    expect(historial.pedidos.map((p) => p.driverId)).toEqual([LUIS]);
  });
  it("los reportes no le cargan a Ana el camión que llevó la ruta; sin la 472, como antes", async () => {
    const pares = [{ choferId: ANA, fecha: HOY }, { choferId: LUIS, fecha: HOY }];
    await conLlaveDeServicio(pares, [], HOY, HOY);
    expect(historial.pedidos.map((p) => p.choferId)).toEqual([LUIS]);
    faltan = [RUTAS];
    await conLlaveDeServicio(pares, [], HOY, HOY);
    expect(historial.pedidos.map((p) => p.choferId)).toEqual([ANA, LUIS]);
  });
});
const usuarioChofer = () => { perfil = { role: "driver", permissions: [], module_access: ["deliveries"] }; };

describe("sin la migración 472, todo como hoy", () => {
  beforeEach(() => { faltan = [RUTAS]; });
  it("los choferes siguen igual y no se ofrece camión en las rutas", async () => {
    const j = await lee("date=" + HOY);
    expect(j).toMatchObject({ enabled: true, canAssign: true, canAssignRoutes: false });
    expect(j.assignments).toHaveLength(2);
    expect((await manda(PUT, "PUT", { date: HOY, driver_id: ANA, imei: T3 })).status).toBe(200);
    expect((await manda(PUT, "PUT", { date: HOY, route: "Route 2", imei: T3 })).status).toBe(503);
  });
  it("renombrar o soltar no es un error", async () => {
    expect((await manda(POST, "POST", { action: "release_route", route: "Route 2", date: HOY })).status).toBe(200);
    tablas.settings = [{ route_buckets: ["Juan"] }];
    expect((await manda(POST, "POST", { action: "rename_route", from: "Route 2", to: "Juan" })).status).toBe(200);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrdenDeMuestra } from "./muestra-de-registros";

// Una base de mentira que apunta cada consulta y devuelve SOLO las columnas pedidas.
type Fila = Record<string, unknown>;
type Consulta = { tabla: string; columnas: string[]; filtros: unknown[][] };
const g = vi.hoisted(() => ({ yo: "" as string | null, tablas: {} as Record<string, Record<string, unknown>[]>, consultas: [] as { tabla: string; columnas: string[]; filtros: unknown[][] }[],
  falla: null as null | ((c: { tabla: string; columnas: string[] }) => { error: { code: string; message: string }; status: number } | "revienta" | null) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({
  auth: { getSession: async () => ({ data: { session: g.yo ? { user: { id: g.yo } } : null } }) },
  from: (tabla: string) => {
    const c: Consulta = { tabla, columnas: [], filtros: [] };
    g.consultas.push(c);
    let tope = Infinity, tramo: [number, number] = [0, Infinity];
    const da = () => {
      const mal = g.falla?.(c);
      if (mal === "revienta") throw new Error("red");
      if (mal) return { data: null, ...mal };
      const pasan = (g.tablas[tabla] ?? []).filter((f) => c.filtros.every(([op, k, v]) => (op === "eq" ? f[k as string] === v : op === "in" ? (v as unknown[]).includes(f[k as string]) : true)));
      return { data: pasan.slice(tramo[0], tramo[1] + 1).slice(0, tope).map((f) => Object.fromEntries(c.columnas.map((k) => [k, f[k]]))), error: null, status: 200 };
    };
    const q: Fila = { then: (ok: (r: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve().then(da).then(ok, ko) };
    q.select = (s: string) => { c.columnas = s.split(",").map((x) => x.trim()); return q; };
    for (const f of ["eq", "in", "or", "order"]) q[f] = (...a: unknown[]) => { c.filtros.push([f, ...a]); return q; };
    q.limit = (n: number) => { tope = n; c.filtros.push(["limit", n]); return q; };
    q.range = (a: number, b: number) => { tramo = [a, b]; return q; };
    return q;
  },
}) }));

import { AJUSTES_DE_MUESTRA, ORDEN, P, hoyDe, ordenesDeMuestra } from "./muestra-de-registros";
import { claveDeRuta } from "./registros";
import { olvidaQuienMira, registrosDeSupabase } from "./registros-supabase";

const AHORA = Date.parse("2026-12-27T18:00:00Z"), HOY = hoyDe(AHORA);
const PRIVADO = ["order_no", "order_code", "order_suffix", "invoice_num", "invoices_extra", "po2", "account", "pickup_name", "delivery_address", "delivery_name", "devolucion_factura"];
const de = (tabla: string) => g.consultas.filter((c) => c.tabla === tabla);
const ids = (c: Consulta) => c.filtros.find((f) => f[0] === "in")?.[2];
const VENTAS = P(2), ADMIN = P(1);

beforeEach(() => {
  olvidaQuienMira();
  const conMas = (d: OrdenDeMuestra) => ({ ...d, is_training: false, delivery_phone: "no", photos: "no" });
  Object.assign(g, { yo: VENTAS, consultas: [], falla: null, tablas: {
    deliveries: [...ordenesDeMuestra(AHORA).map(conMas), { ...conMas(ordenesDeMuestra(AHORA)[0]), id: P(77), is_training: true }],
    profiles: [{ id: ADMIN, role: "admin", store: "Oficina", full_name: "Alma Demo" }, { id: VENTAS, role: "sales", store: "Tienda Norte", full_name: "Ana Prueba" }],
    perfiles_publicos: [{ id: P(3), role: "driver", full_name: "Bruno Ejemplo" }, { id: P(9), role: "driver", full_name: "Hugo Simulado" }],
    settings: [{ id: 1, ...AJUSTES_DE_MUESTRA }],
  } });
});
/** Nunca, en ninguna consulta de ninguna prueba. */
const nuncaDeMas = () => { for (const c of de("deliveries")) { expect(c.columnas).not.toEqual(expect.arrayContaining([expect.stringMatching(/\*|phone|photo|contact/)])); expect(c.filtros).toContainEqual(["eq", "is_training", false]); } };

describe("órdenes", () => {
  it("la que no puedo abrir: una sola consulta, sin nada que enseñar; igual que la que no existe y la de práctica", async () => {
    const r = await registrosDeSupabase().ordenes([ORDEN.ajena, ORDEN.inexistente, P(77)]);
    expect([...r.values()]).toEqual([{ ve: false }, { ve: false }, { ve: false }]);
    expect(de("deliveries")).toHaveLength(1);
    expect(de("deliveries")[0].columnas).toEqual(["id", "stage", "created_by", "assigned_sales_rep"]);
    nuncaDeMas();
  });
  it("muchas: una consulta por paso, y el segundo solo con las que pasaron", async () => {
    const r = await registrosDeSupabase().ordenes([ORDEN.entregada.toUpperCase(), ORDEN.ajena, ORDEN.pendiente, ORDEN.anulada, ORDEN.entregada, ORDEN.inexistente]);
    expect(de("deliveries")).toHaveLength(2);
    expect(ids(de("deliveries")[1])).toEqual([ORDEN.entregada, ORDEN.pendiente, ORDEN.anulada]);
    expect(r.size).toBe(5);
    expect(r.get(ORDEN.entregada)).toMatchObject({ ve: true, orden: { numero: "DEMO-1001", cliente: "Cliente Inventado Uno" } });
    expect(r.get(ORDEN.anulada)).toMatchObject({ ve: true, orden: { anulada: true } });
    expect(r.get(ORDEN.ajena)).toEqual({ ve: false });
    expect(de("deliveries")[1].columnas).not.toContain("delivery_address");   // la ficha no la enseña: no se pide
    nuncaDeMas();
  });
  it("más de cien ids: en tandas; ninguno: ninguna consulta", async () => {
    await registrosDeSupabase().ordenes([]);
    expect(g.consultas).toEqual([]);
    await registrosDeSupabase().ordenes(Array.from({ length: 150 }, (_, i) => P(1000 + i)));
    expect(de("deliveries").map((c) => (ids(c) as string[]).length)).toEqual([100, 50]);
  });
  it("quién mira se lee una vez; otra persona, se vuelve a leer; sin sesión o sin perfil, nada", async () => {
    const f = registrosDeSupabase();
    await Promise.all([f.ordenes([ORDEN.ajena]), f.ordenes([ORDEN.ajena])]); await f.ordenes([ORDEN.ajena]);
    expect(de("profiles")).toHaveLength(1);
    g.yo = ADMIN;
    expect((await f.ordenes([ORDEN.ajena])).get(ORDEN.ajena)).toMatchObject({ ve: true });
    g.consultas = [];
    for (const yo of [null, P(50)]) { g.yo = yo; expect((await f.ordenes([ORDEN.entregada])).get(ORDEN.entregada)).toEqual({ ve: false }); }
    expect(de("deliveries")).toEqual([]);
  });
  it("la base dice que no: no disponible, sin lanzar; sin red: lanza «sin-conexion» y luego se recupera", async () => {
    const f = registrosDeSupabase(), pide = () => f.ordenes([ORDEN.entregada]).then((r) => r.get(ORDEN.entregada)!.ve, (e) => e.codigo);
    for (const tabla of ["profiles", "deliveries"]) {
      olvidaQuienMira();
      g.falla = (c) => (c.tabla === tabla ? { error: { code: "42501", message: "no" }, status: 403 } : null);
      expect(await pide()).toBe(false);
      olvidaQuienMira();
      g.falla = (c) => (c.tabla === tabla ? { error: { code: "", message: "TypeError: Failed to fetch" }, status: 0 } : null);
      expect(await pide()).toBe("sin-conexion");
      g.falla = (c) => (c.tabla === tabla ? "revienta" : null);
      expect(await pide()).toBe("sin-conexion");
      g.falla = null;
      expect(await pide()).toBe(true);
    }
  });
  it("si a la base le falta una columna opcional, se lee sin ella", async () => {
    g.falla = (c) => (c.columnas.includes("devolucion_num") ? { error: { code: "42703", message: "column deliveries.devolucion_num does not exist" }, status: 400 } : null);
    expect((await registrosDeSupabase().ordenes([ORDEN.entregada])).get(ORDEN.entregada)).toMatchObject({ ve: true });
  });
});

describe("para elegir", () => {
  it("buscar: a ventas se le acota en la base; el segundo paso, solo las que puede abrir", async () => {
    const r = await registrosDeSupabase().buscaOrdenes("#DM10");
    const [uno, dos] = de("deliveries");
    expect(uno.filtros.filter((f) => f[0] === "or")).toHaveLength(2);
    expect(uno.filtros).toEqual(expect.arrayContaining([["order", "order_no", { ascending: false }], ["limit", 20]]));
    expect(uno.columnas).toEqual(["id", "stage", "created_by", "assigned_sales_rep"]);
    expect(ids(dos)).not.toContain(ORDEN.ajena);
    expect(r.map((o) => o.id)).toEqual([ORDEN.entregada, ORDEN.pendiente, ORDEN.manana, ORDEN.anulada, ORDEN.borrador]);
    nuncaDeMas();
  });
  it("sin texto, las recientes; al resto de los papeles no se les acota; un fallo lanza", async () => {
    g.yo = ADMIN;
    expect(await registrosDeSupabase().buscaOrdenes("")).toHaveLength(8);
    expect(de("deliveries")[0].filtros.filter((f) => f[0] === "or")).toEqual([]);
    g.falla = (c) => (c.tabla === "deliveries" ? { error: { code: "XX000", message: "x" }, status: 500 } : null);
    await expect(registrosDeSupabase().buscaOrdenes("")).rejects.toMatchObject({ codigo: "sin-conexion" });
  });
  it("choferes: los que veo; sin ajustes, ninguno", async () => {
    expect(await registrosDeSupabase().choferes()).toEqual([{ id: P(3), nombre: "Bruno Ejemplo" }]);
    olvidaQuienMira(); g.tablas.settings = [];
    expect(await registrosDeSupabase().choferes()).toEqual([]);
  });
});

describe("rutas", () => {
  it("la entera: código, factura, cliente y dirección se piden solo de las que puedo abrir; de la otra no sale ni el código", async () => {
    const r = await registrosDeSupabase().ruta(P(3), HOY);
    expect(r).toMatchObject({ ve: true, chofer: { nombre: "Bruno Ejemplo" }, dia: HOY });
    if (r.ve) {
      expect(r.paradas.map((p) => p.orden_id)).toHaveLength(6);
      const ajenas = r.paradas.filter((p) => p.orden_id === ORDEN.ajena);
      expect(ajenas.map((p) => [p.puedo_abrir, p.numero, p.codigo, p.lugar, p.ventana, p.pallets])).toEqual([[false, "", null, null, null, null], [false, "", null, null, null, null]]);
      expect(JSON.stringify(ajenas)).not.toMatch(/DM102|DEMO-1002|Inventado|Tienda/);
      expect(r.paradas.every((p) => p.a_bordo_despues === null)).toBe(true);
      expect(r.paradas.filter((p) => p.puedo_abrir).map((p) => p.numero)).toEqual(["DEMO-1001", "DEMO-1001", "DEMO-1003", "DEMO-1003"]);
    }
    const [decide, ...resto] = de("deliveries");
    expect(decide.columnas).toEqual(["id", "stage", "created_by", "assigned_sales_rep", "assigned_driver", "delivery_date", "order_type"]);
    expect(resto).toHaveLength(2);
    for (const c of resto) if (c.columnas.some((k) => PRIVADO.includes(k))) expect(ids(c)).toEqual([ORDEN.entregada, ORDEN.pendiente]);
    expect(resto.filter((c) => c.columnas.includes("account"))).toHaveLength(1);
    nuncaDeMas();
  });
  it("de un chofer que no veo: solo se pide lo que decide; y si nada viene a mi tienda, no está disponible", async () => {
    g.tablas.deliveries = g.tablas.deliveries.filter((d) => d.id !== ORDEN.intertienda);
    expect(await registrosDeSupabase().ruta(P(9), HOY)).toEqual({ ve: false });
    expect(de("deliveries")).toHaveLength(1);
    expect(de("deliveries")[0].columnas).not.toContain("delivery_name");
  });
  it("de un chofer que no veo: a qué tienda llega se pide solo de sus órdenes entre tiendas, nunca de las de cliente", async () => {
    const r = await registrosDeSupabase().ruta(P(9), HOY);
    expect(r).toMatchObject({ ve: true });
    if (r.ve) expect(r.paradas.map((p) => p.orden_id)).toEqual([ORDEN.intertienda, ORDEN.intertienda]);
    const [decide, destino] = de("deliveries");
    expect(decide.columnas).toEqual(["id", "stage", "created_by", "assigned_sales_rep", "assigned_driver", "delivery_date", "order_type"]);
    expect(destino.columnas).toEqual(["id", "delivery_name"]);
    expect(ids(destino)).toEqual([ORDEN.intertienda]);
    // Ninguna consulta pide el sitio de entrega (ni nada privado) de la orden a cliente de ese chofer.
    for (const c of de("deliveries").slice(1)) if (c.columnas.some((k) => PRIVADO.includes(k))) expect(ids(c)).not.toContain(ORDEN.deHugo);
    nuncaDeMas();
  });
  it("varias: una sola tanda, sin leer lo que se enseña", async () => {
    const refs = [{ chofer: P(3), dia: HOY }, { chofer: P(3), dia: "2026-12-28" }, { chofer: P(9), dia: HOY }, { chofer: P(9), dia: "2026-12-28" }, { chofer: P(70), dia: HOY }];
    const r = await registrosDeSupabase().rutas(refs);
    expect(refs.map((x) => { const v = r.get(claveDeRuta(x.chofer, x.dia))!; return v.ve ? v.resumen.paradas : null; })).toEqual([6, 2, 2, null, null]);
    // Dos de órdenes: lo que decide, y a qué tienda llega la Intertienda del chofer que no veo entero.
    expect([de("deliveries").length, de("perfiles_publicos").length, de("settings").length]).toEqual([2, 1, 1]);
    expect(de("deliveries")[1].columnas).toEqual(["id", "delivery_name"]);
    expect(ids(de("deliveries")[1])).toEqual([ORDEN.intertienda]);
  });
  it("si la base corta la respuesta, se pide el resto", async () => {
    const base = g.tablas.deliveries[0];
    g.yo = ADMIN; g.tablas.deliveries = Array.from({ length: 1001 }, (_, i) => ({ ...base, id: P(5000 + i) }));
    const v = (await registrosDeSupabase().rutas([{ chofer: P(3), dia: HOY }])).get(claveDeRuta(P(3), HOY));
    expect(v).toMatchObject({ ve: true, resumen: { paradas: 2002 } });
    expect(de("deliveries")).toHaveLength(2);
  });
  it("sin ajustes, con la base diciendo que no, o sin paradas", async () => {
    const f = registrosDeSupabase();
    expect(await f.ruta(P(3), "2026-12-01")).toEqual({ ve: true, chofer: { id: P(3), nombre: "Bruno Ejemplo" }, dia: "2026-12-01", paradas: [] });
    g.falla = (c) => (c.tabla === "deliveries" && c.columnas.includes("route_seq") ? { error: { code: "42501", message: "no" }, status: 403 } : null);
    expect(await f.ruta(P(3), HOY)).toEqual({ ve: false });
    olvidaQuienMira(); g.falla = null; g.tablas.settings = [];
    expect(await f.ruta(P(3), HOY)).toEqual({ ve: false });
  });
});

describe("/hoy", () => {
  it("una consulta, de hoy, sin práctica y sin nada que nombre la orden; a ventas, solo las suyas", async () => {
    const r = await registrosDeSupabase().miDia(HOY);
    expect(r).toMatchObject({ alcance: "mias" });
    expect(de("deliveries")).toHaveLength(1);
    const { columnas, filtros } = de("deliveries")[0];
    expect(columnas).toEqual(["id", "stage", "created_by", "assigned_sales_rep", "store", "pickup_name", "assigned_driver"]);
    expect(filtros).toEqual(expect.arrayContaining([["eq", "delivery_date", HOY], ["or", `stage.eq.draft,created_by.eq.${VENTAS},assigned_sales_rep.eq.${VENTAS}`]]));
    nuncaDeMas();
  });
  it("si la base no contesta lanza: un cero mentiría; sin ajustes, null", async () => {
    g.falla = (c) => (c.tabla === "deliveries" ? { error: { code: "42501", message: "no" }, status: 403 } : null);
    await expect(registrosDeSupabase().miDia(HOY)).rejects.toMatchObject({ codigo: "sin-conexion" });
    olvidaQuienMira(); g.falla = null; g.tablas.settings = [];
    expect(await registrosDeSupabase().miDia(HOY)).toBeNull();
  });
});

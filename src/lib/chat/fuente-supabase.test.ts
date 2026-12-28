import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Res = { data: unknown; error: { code?: string; message?: string } | null };
type Canal = { tema: string; op: unknown; llega: (m: unknown) => void; pantalla: (m: unknown) => void; estado: (s: string) => void };
const g = vi.hoisted(() => ({
  yo: "u" as string | null, rpc: vi.fn(), filas: [] as Res[], pasos: [] as unknown[][], canales: [] as Canal[], quitados: 0, orden: [] as string[], creados: 0,
  subidas: [] as unknown[][], almacen: { data: null, error: null } as { data: unknown; error: unknown },
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => {
  g.creados++;
  const consulta = (tabla: string) => {
    const pasos: unknown[] = [tabla];
    g.pasos.push(pasos);
    const q: Record<string, unknown> = { then: (ok: (r: Res) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(g.filas.shift() ?? { data: [], error: null }).then(ok, ko) };
    for (const f of ["select", "eq", "is", "not", "or", "lt", "gt", "lte", "in", "range", "order", "limit", "maybeSingle"]) q[f] = (...a: unknown[]) => { pasos.push([f, ...a]); return q; };
    return q;
  };
  return {
    auth: { getSession: async () => ({ data: { session: g.yo ? { user: { id: g.yo } } : null } }) },
    storage: { from: (cubo: string) => ({
      uploadToSignedUrl: async (...a: unknown[]) => { g.orden.push("sube"); g.subidas.push([cubo, ...a]); return g.almacen; },
    }) },
    rpc: g.rpc, from: consulta, realtime: { setAuth: async () => { g.orden.push("setAuth"); } },
    channel: (tema: string, op: unknown) => {
      g.orden.push("channel");
      const c = { tema, op } as Canal;
      const api = { on: (_t: string, de: { event: string }, f: Canal["llega"]) => { if (de.event === "pantalla") c.pantalla = f; else c.llega = f; return api; }, subscribe: (f: Canal["estado"]) => { c.estado = f; return api; } };
      g.canales.push(c);
      return api;
    },
    removeChannel: async () => { g.quitados++; return "ok"; },
  };
} }));

import { ACCESO_CERRADO, COLUMNAS_DE_ADJUNTO, COLUMNAS_DE_FIJADO, COLUMNAS_DE_GUARDADO, COLUMNAS_DE_MENSAJE, COLUMNAS_DE_MIEMBRO, COLUMNAS_DE_REACCION, ErrorDeChat, SIN_PARTE_2, TAMANO_MAXIMO_DE_ARCHIVO } from "./contrato";
import { fuenteDeSupabase, leeSenal } from "./fuente-supabase";
import { leeRegistros } from "./registros";

const id = (n: number) => "00000000-0000-0000-0000-" + String(n).padStart(12, "0");
const C = id(1), M = id(2), A = id(3);
const ABIERTO = { puedo: true, aviso_aceptado: true, para_todos: false, soy_admin: false, vista_admin: false };
const codigo = (p: Promise<unknown>) => p.then(() => "ninguno", (e) => (e instanceof ErrorDeChat ? e.codigo : "otro"));
const ratito = () => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  Object.assign(g, { yo: A, filas: [], pasos: [], canales: [], quitados: 0, orden: [], creados: 0, subidas: [], almacen: { data: { path: "x" }, error: null } });
  g.rpc.mockReset().mockResolvedValue({ data: [ABIERTO], error: null });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("misAvisos()", () => {
  it("lo que contesta la base; null si la función no existe (sin la 450); y si falla la red, falla, para no perder lo que hubiera", async () => {
    g.rpc.mockResolvedValue({ data: [{ canales: "nada", hilos: false, hilos_en: { a: true } }], error: null });
    expect(await fuenteDeSupabase().misAvisos()).toEqual({ canales: "nada", hilos: false, hilos_en: { a: true } });
    g.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "x" } });
    expect(await fuenteDeSupabase().misAvisos()).toBeNull();
    g.rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "x" } });
    await expect(fuenteDeSupabase().misAvisos()).rejects.toMatchObject({ codigo: "sin-conexion" });
  });
});

describe("acceso()", () => {
  it.each([
    ["la función no existe", () => g.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "x" } })],
    ["la red falla", () => g.rpc.mockRejectedValue(new Error("red"))], ["no contesta filas", () => g.rpc.mockResolvedValue({ data: [], error: null })],
  ])("si %s: cerrado, con yo, sin lanzar y sin escribir en la consola", async (_n, prepara) => {
    prepara();
    const consola = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    expect(await fuenteDeSupabase().acceso()).toEqual({ ...ACCESO_CERRADO, yo: A });
    for (const s of consola) { expect(s).not.toHaveBeenCalled(); s.mockRestore(); }
  });
  it("una sola llamada por carga, aunque pregunten varios a la vez", async () => {
    const f = fuenteDeSupabase();
    expect((await Promise.all([f.acceso(), f.acceso()]))[1]).toEqual({ ...ABIERTO, yo: A });
    await f.acceso();
    expect(g.rpc).toHaveBeenCalledTimes(1);
  });
  it("sin sesión no pregunta a la base ni se queda guardado; otra persona se vuelve a preguntar", async () => {
    g.yo = null;
    const f = fuenteDeSupabase();
    expect(await f.acceso()).toEqual({ ...ACCESO_CERRADO, yo: null });
    expect(g.rpc).not.toHaveBeenCalled();
    g.yo = A; expect((await f.acceso()).puedo).toBe(true);
    g.yo = C; g.rpc.mockResolvedValue({ data: [ACCESO_CERRADO], error: null });
    expect(await f.acceso()).toEqual({ ...ACCESO_CERRADO, yo: C });
  });
  it("crear la fuente no crea ningún cliente", () => { fuenteDeSupabase(); expect(g.creados).toBe(0); });
});

describe("la forma de la señal", () => {
  it("deja pasar las tres, solo con sus campos", () => {
    expect(leeSenal({ t: "mensaje", c: C, m: M, s: "7", a: A, x: 1, cuerpo: "no" })).toEqual({ t: "mensaje", c: C, m: M, s: 7, a: A, x: 1 });
    expect(leeSenal({ t: "mensaje", c: C, m: M, s: 7, a: null, x: 2 })).toEqual({ t: "mensaje", c: C, m: M, s: 7, a: null });
    expect(leeSenal({ t: "cambio", c: C, m: M })).toEqual({ t: "cambio", c: C, m: M });
    expect(leeSenal({ t: "conversacion", c: C, m: M })).toEqual({ t: "conversacion", c: C });
    expect(leeSenal({ t: "fijados", c: C, m: M })).toEqual({ t: "fijados", c: C });
    expect(leeSenal({ t: "fijados", c: "x" })).toBeNull();
  });
  it("parte 2: el hilo (h, y k solo con él) y las reacciones (r)", () => {
    const m = { t: "mensaje", c: C, m: M, s: 7, a: null };
    expect(leeSenal({ ...m, h: A, k: 1 })).toEqual({ ...m, h: A, k: 1 });
    expect(leeSenal({ ...m, h: A, k: 2 })).toEqual({ ...m, h: A });
    for (const mal of [{ h: "x", k: 1 }, { k: 1 }]) expect(leeSenal({ ...m, ...mal })).toEqual(m);
    expect(leeSenal({ t: "cambio", c: C, m: M, r: 1 })).toEqual({ t: "cambio", c: C, m: M, r: 1 });
    expect(leeSenal({ t: "cambio", c: C, m: M, r: "1" })).toEqual({ t: "cambio", c: C, m: M });
  });
  it.each([null, undefined, "x", 1, {}, [], { t: "mensaje", c: C, m: M }, { t: "mensaje", c: C, m: M, s: -1 }, { t: "mensaje", c: "x", m: M, s: 1 },
    { t: "cambio", c: C }, { t: "otra", c: C, m: M, s: 1 }])("rechaza %o", (x) => expect(leeSenal(x)).toBeNull());
});

describe("escuchar()", () => {
  it("un canal privado para todos, con el token puesto antes; se quita con el último", async () => {
    const f = fuenteDeSupabase(), uno = vi.fn(), dos = vi.fn(), e1 = vi.fn(), e2 = vi.fn();
    const deja1 = f.escuchar(uno, e1);
    await ratito();
    expect(g.orden).toEqual(["setAuth", "channel"]);
    expect(g.canales[0]).toMatchObject({ tema: "chat:u:" + A, op: { config: { private: true } } });
    g.canales[0].estado("SUBSCRIBED"); g.canales[0].estado("CHANNEL_ERROR"); g.canales[0].estado("SUBSCRIBED");
    expect(e1.mock.calls.flat()).toEqual(["conectado", "sin-conexion", "conectado"]);
    const deja2 = f.escuchar(dos, e2);
    await ratito();
    expect(e2.mock.calls.flat()).toEqual(["conectado"]);
    g.canales[0].llega({ payload: { t: "cambio", c: C, m: M } }); g.canales[0].llega({ payload: { t: "mala" } }); g.canales[0].llega({});
    expect([uno.mock.calls, dos.mock.calls]).toEqual([[[{ t: "cambio", c: C, m: M }]], [[{ t: "cambio", c: C, m: M }]]]);
    // Compartir pantalla va por el mismo canal, con su propio evento, y solo le llega a quien la escucha.
    const pan = vi.fn(), cerrada = { t: "cerrada", c: C, s: M, q: A };
    const deja3 = f.pantalla.escucha(pan);
    g.canales[0].pantalla({ payload: cerrada }); g.canales[0].pantalla({ payload: { ...cerrada, q: 1 } });
    expect([pan.mock.calls, uno.mock.calls.length, g.canales.length]).toEqual([[[cerrada]], 1, 1]);
    deja3();
    deja1(); deja1();
    expect(g.quitados).toBe(0);
    deja2();
    expect([g.canales.length, g.quitados]).toEqual([1, 1]);
    g.canales[0].estado("CLOSED");
    expect(e2).toHaveBeenCalledTimes(1);
  });
  it("sin acceso no abre nada", async () => {
    g.rpc.mockResolvedValue({ data: [ACCESO_CERRADO], error: null });
    const e = vi.fn();
    fuenteDeSupabase().escuchar(vi.fn(), e);
    await ratito();
    expect([g.canales.length, e.mock.calls.flat()]).toEqual([0, ["sin-conexion"]]);
  });
  it("dejar de escuchar antes de que abra no deja un canal suelto; volver a escuchar abre uno", async () => {
    const f = fuenteDeSupabase();
    f.escuchar(vi.fn())(); f.escuchar(vi.fn());
    await ratito();
    expect(g.canales.length).toBe(1);
  });
  it("si el servidor lo cierra, se abre otro, con calma", async () => {
    vi.useFakeTimers();
    fuenteDeSupabase().escuchar(vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    g.canales[0].estado("CLOSED");
    await vi.advanceTimersByTimeAsync(4999); expect(g.canales.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1); expect(g.canales.length).toBe(2);
    g.canales[1].estado("CLOSED");
    await vi.advanceTimersByTimeAsync(9999); expect(g.canales.length).toBe(2);
    await vi.advanceTimersByTimeAsync(1); expect(g.canales.length).toBe(3);
  });
});

describe("leer", () => {
  it("mensajes: solo la línea principal, del más viejo al más nuevo, con seq numérico", async () => {
    g.filas = [{ data: [{ id: "b", seq: "9" }, { id: "a", seq: 8 }], error: null }];
    expect(await fuenteDeSupabase().mensajes(C, { antes: 10, limite: 2 })).toEqual([{ id: "a", seq: 8 }, { id: "b", seq: 9 }]);
    expect(g.pasos[0]).toEqual(expect.arrayContaining([["eq", "conversacion_id", C], ["or", "hilo_de.is.null,tambien_al_canal.is.true"], ["lt", "seq", 10], ["limit", 2]]));
  });
  it("mensajesDesde sigue pidiendo mientras la página venga llena", async () => {
    g.filas = [{ data: Array.from({ length: 500 }, (_, i) => ({ seq: i + 1 })), error: null }, { data: [{ seq: 501 }], error: null }];
    expect((await fuenteDeSupabase().mensajesDesde(C, 0)).length).toBe(501);
    expect(g.pasos[1]).toContainEqual(["gt", "seq", 500]);
  });
  it("un mensaje borrado ya no viene: null", async () => { g.filas = [{ data: null, error: null }]; expect(await fuenteDeSupabase().mensaje(M)).toBeNull(); });
  it("de los miembros solo pide las columnas permitidas", async () => {
    await fuenteDeSupabase().miembros(C);
    expect(g.pasos[0]).toContainEqual(["select", COLUMNAS_DE_MIEMBRO]);
  });
  it("personas: las activas, una vez; si falla, se puede reintentar", async () => {
    const f = fuenteDeSupabase();
    g.filas = [{ data: null, error: { code: "XX000" } }, { data: [{ id: A, full_name: null }], error: null }];
    expect(await codigo(f.personas())).toBe("sin-conexion");
    expect(await f.personas()).toEqual([{ id: A, full_name: "" }]);
    await f.personas();
    expect(g.pasos.length).toBe(2);
    expect(g.pasos[1]).toContainEqual(["is", "left_at", null]);
  });
  it("resumen: los números, como números", async () => {
    g.rpc.mockResolvedValue({ data: [{ leido_hasta: "5", ultimo_seq: "6" }, { leido_hasta: 0, ultimo_seq: null }], error: null });
    expect(await fuenteDeSupabase().resumen()).toEqual([{ leido_hasta: 5, ultimo_seq: 6 }, { leido_hasta: 0, ultimo_seq: null }]);
  });
  it("un fallo de la base sale como ErrorDeChat con su código", async () => {
    g.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "chat: falta aceptar el aviso" } });
    expect(await codigo(fuenteDeSupabase().marcarLeido(C, 3))).toBe("falta-aviso");
  });
});

describe("la vista de administrador", () => {
  const base = (falla: number, abre: Res = { data: null, error: null }) => {
    let quedan = falla;
    g.rpc.mockImplementation(async (fn: string) => {
      if (fn === "chat_admin_abrir") return abre;
      return quedan-- > 0 ? { data: null, error: { code: "55000", message: "chat: abre primero la conversacion" } } : { data: [{ seq: "9" }, { seq: 8 }], error: null };
    });
  };
  const llamadas = () => g.rpc.mock.calls.map((c) => c[0].replace("chat_admin_", ""));
  it("la primera página deja antes el rastro; las siguientes no lo repiten", async () => {
    base(0);
    const f = fuenteDeSupabase();
    expect(await f.admin.mensajes(C)).toEqual([{ seq: 8 }, { seq: 9 }]);
    await f.admin.mensajes(C, { antes: 8 });
    expect(llamadas()).toEqual(["abrir", "mensajes", "mensajes"]);
    expect(g.rpc.mock.calls[2][1]).toEqual({ p_conv: C, p_antes: 8, p_limite: 50 });
  });
  it("si el día cambió a medias, abre y reintenta UNA vez", async () => {
    base(1);
    expect(await fuenteDeSupabase().admin.mensajes(C, { antes: 8 })).toHaveLength(2);
    expect(llamadas()).toEqual(["mensajes", "abrir", "mensajes"]);
    g.rpc.mockClear(); base(9);
    expect(await codigo(fuenteDeSupabase().admin.mensajes(C, { antes: 8 }))).toBe("sin-conexion");
    expect(llamadas()).toEqual(["mensajes", "abrir", "mensajes"]);
  });
  it.each<[string, () => Promise<Res>, boolean]>([
    ["true", async () => ({ data: true, error: null }), true], ["false", async () => ({ data: false, error: null }), false],
    ["la función no existe", async () => ({ data: null, error: { code: "PGRST202" } }), false], ["otra cosa", async () => ({ data: [true], error: null }), false],
    ["un texto", async () => ({ data: "true", error: null }), false], ["la red falla", async () => { throw new Error("red"); }, false],
  ])("listoParaTodos: %s", async (_n, contesta, esperado) => {
    g.rpc.mockImplementation(contesta);
    expect(await fuenteDeSupabase().admin.listoParaTodos()).toBe(esperado);
    expect(g.rpc.mock.calls).toEqual([["chat_cierre_del_chat_viejo"]]);
  });
  it("si no puede dejar el rastro, no lee", async () => {
    base(0, { data: null, error: { code: "42501" } });
    expect(await codigo(fuenteDeSupabase().admin.mensajes(C))).toBe("sin-permiso");
    expect(llamadas()).toEqual(["abrir"]);
  });
});

describe("escribir por las rutas", () => {
  const contesta = (estado: number, cuerpo: string) => { const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(cuerpo, { status: estado })); vi.stubGlobal("fetch", f); return f; };
  it("enviar", async () => {
    const f = contesta(200, JSON.stringify({ id: M, seq: "7", creado_en: "x" }));
    const envio = { conversacion_id: C, id: M, cuerpo: "Hola" };
    expect(await fuenteDeSupabase().enviar(envio)).toEqual({ id: M, seq: 7, creado_en: "x" });
    expect([f.mock.calls[0][0], JSON.parse(String(f.mock.calls[0][1].body))]).toEqual(["/api/chat/enviar", envio]);
  });
  it("enviar con una orden y una ruta: los registros viajan tal cual a la ruta del servidor", async () => {
    const f = contesta(200, JSON.stringify({ id: M, seq: "8", creado_en: "x" }));
    const envio = { conversacion_id: C, id: M, cuerpo: "Compartió registros del hub", registros: [{ t: "orden" as const, id: M }, { t: "ruta" as const, chofer: A, dia: "2026-12-27" }] };
    await fuenteDeSupabase().enviar(envio);
    expect(JSON.parse(String(f.mock.calls[0][1].body))).toEqual(envio);
  });
  it("abrirDirecto devuelve el id", async () => { contesta(200, JSON.stringify({ id: C })); expect(await fuenteDeSupabase().abrirDirecto([A])).toBe(C); });
  it.each([
    [409, '{"codigo":"ya-existe"}', "ya-existe"], [403, '{"codigo":"falta-aviso"}', "falta-aviso"], [401, '{"error":"x"}', "sin-permiso"], [429, "{}", "muy-seguido"],
    [404, "<html>", "no-disponible"], [503, '{"error":"service_unavailable"}', "sin-conexion"], [400, '{"codigo":"toString"}', "no-valido"], [200, "<html>", "sin-conexion"],
  ])("respuesta %i %s → %s", async (estado, cuerpo, esperado) => { contesta(estado, cuerpo); expect(await codigo(fuenteDeSupabase().borrar(M))).toBe(esperado); });
  it("sin red: sin-conexion", async () => { vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("red"); })); expect(await codigo(fuenteDeSupabase().unirse(C))).toBe("sin-conexion"); });
});

describe("capacidades()", () => {
  const TODO = { hilos: true, reacciones: true, archivos: true, buscar: true };
  const NADA_DE_LA_3 = { fijar: false, guardar: false, filtros: false, actividad: false, archivosDeConversacion: false };
  const TRES = { fijar: true, guardar: true, filtros: true, actividad: true, archivos: true };
  const FALTA = { data: null, error: { code: "PGRST202" } };
  /** Lo que contesta cada marca. */
  const contesta = (dos: () => unknown, tres: () => unknown = () => FALTA) => { g.rpc.mockImplementation(async (fn: string) => (fn === "chat_parte_2" ? dos() : tres())); };
  it.each<[string, () => unknown, object]>([
    ["una fila", () => ({ data: [TODO], error: null }), TODO], ["la fila suelta", () => ({ data: { ...TODO, otra: 1 }, error: null }), TODO],
    ["con algo apagado", () => ({ data: [{ ...TODO, archivos: false }], error: null }), { ...TODO, archivos: false }],
    ["no existe", () => ({ data: null, error: { code: "PGRST202" } }), SIN_PARTE_2], ["error con datos", () => ({ data: [TODO], error: { code: "XX000" } }), SIN_PARTE_2],
    ["sin filas", () => ({ data: [], error: null }), SIN_PARTE_2], ["dos filas", () => ({ data: [TODO, TODO], error: null }), SIN_PARTE_2], ["null", () => ({ data: null, error: null }), SIN_PARTE_2],
    ["true", () => ({ data: true, error: null }), SIN_PARTE_2], ["le falta uno", () => ({ data: [{ hilos: true, reacciones: true, archivos: true }], error: null }), SIN_PARTE_2],
    ["textos", () => ({ data: [{ ...TODO, buscar: "true" }], error: null }), SIN_PARTE_2], ["la red falla", () => { throw new Error("red"); }, SIN_PARTE_2], ["nada", () => undefined, SIN_PARTE_2],
  ])("la parte 2, sin la 451: %s", async (_n, dos, esperado) => {
    contesta(dos);
    expect(await fuenteDeSupabase().capacidades()).toEqual({ ...NADA_DE_LA_3, ...esperado });
    expect(g.rpc.mock.calls).toEqual([["chat_parte_2"], ["chat_parte_3"]]);
  });
  it.each<[string, () => unknown, object]>([
    ["está entera", () => ({ data: [TRES], error: null }), { fijar: true, guardar: true, filtros: true, actividad: true, archivosDeConversacion: true }],
    ["con algo apagado", () => ({ data: [{ ...TRES, archivos: false }], error: null }), { fijar: true, guardar: true, filtros: true, actividad: true, archivosDeConversacion: false }],
    ["no existe", () => FALTA, NADA_DE_LA_3], ["le falta una", () => ({ data: [{ ...TRES, filtros: undefined }], error: null }), NADA_DE_LA_3], ["la red falla", () => { throw new Error("red"); }, NADA_DE_LA_3],
  ])("la 451 %s: lo de la parte 2 no cambia, y sus «archivos» no se confunden", async (_n, tres, esperado) => {
    contesta(() => ({ data: [{ ...TODO, archivos: false }], error: null }), tres);
    expect(await fuenteDeSupabase().capacidades()).toEqual({ ...TODO, archivos: false, ...esperado });
  });
  it("lo que contestó bien se guarda, cada parte por su lado; un fallo, no", async () => {
    const f = fuenteDeSupabase();
    let hay = false;
    contesta(() => { if (!hay) throw new Error("red"); return { data: [TODO], error: null }; }, () => ({ data: [TRES], error: null }));
    const solo3 = { ...SIN_PARTE_2, fijar: true, guardar: true, filtros: true, actividad: true, archivosDeConversacion: true };
    expect(await Promise.all([f.capacidades(), f.capacidades()])).toEqual([solo3, solo3]);
    hay = true;
    expect([await f.capacidades(), await f.capacidades()]).toEqual([{ ...solo3, ...TODO }, { ...solo3, ...TODO }]);
    expect(g.rpc.mock.calls.map((c) => c[0])).toEqual(["chat_parte_2", "chat_parte_3", "chat_parte_2"]);
  });
  it("quien escucha o pregunta su acceso (la burbuja) no la llama", async () => {
    const f = fuenteDeSupabase();
    f.escuchar(vi.fn()); await f.acceso(); await ratito();
    expect(g.rpc.mock.calls.map((c) => c[0])).toEqual(["chat_mi_acceso"]);
  });
});

describe("órdenes y rutas compartidas: «meta» se pide y llega entero por todos los caminos que leen mensajes", () => {
  const meta = { registros: [{ t: "orden", id: M }, { t: "ruta", chofer: A, dia: "2026-12-27" }] };
  const m = (seq: number) => ({ id: M, seq: String(seq), cuerpo: "Compartió registros del hub", meta });
  const todas = () => { for (const p of g.pasos.filter((x) => x[0] === "chat_mensajes")) expect(p).toContainEqual(["select", COLUMNAS_DE_MENSAJE]); };
  it("la constante lo lleva", () => { expect(COLUMNAS_DE_MENSAJE.split(", ")).toContain("meta"); });
  it.each([
    ["mensajes", [[m(5)]], async () => (await fuenteDeSupabase().mensajes(C))[0]],
    ["mensajesDesde", [[m(5)]], async () => (await fuenteDeSupabase().mensajesDesde(C, 0))[0]],
    ["mensajesAlrededor", [[m(5)], []], async () => (await fuenteDeSupabase().mensajesAlrededor(C, 5, 2))[0]],
    ["mensaje (el que avisa la señal)", [m(5)], async () => fuenteDeSupabase().mensaje(M)],
    ["hilo: la raíz", [m(5), []], async () => (await fuenteDeSupabase().hilo(M)).raiz],
    ["hilo: una respuesta", [null, [m(6)]], async () => (await fuenteDeSupabase().hilo(M)).respuestas[0]],
  ] as const)("%s", async (_n, filas, lee) => {
    g.filas = filas.map((data) => ({ data, error: null }));
    const leido = await lee();
    expect(leido?.meta).toEqual(meta);
    expect(leeRegistros(leido?.meta)).toHaveLength(2);
    expect(g.pasos.some((x) => x[0] === "chat_mensajes")).toBe(true);
    todas();
  });
});

describe("hilos", () => {
  const fila = { raiz_id: M, conversacion_id: C, raiz_seq: "5", raiz_creado_en: "x", raiz_borrada: false, respuestas: 2, ultimo_seq: "9", ultima_en: "x", autores: null };
  const leida = { ...fila, raiz_seq: 5, ultimo_seq: 9, autores: [] };
  it("hilo: la raíz y todas sus respuestas en orden, página a página", async () => {
    g.filas = [{ data: { id: M, seq: "5" }, error: null }, { data: Array.from({ length: 500 }, (_, i) => ({ seq: String(i + 6) })), error: null }, { data: [{ seq: 506 }], error: null }];
    const h = await fuenteDeSupabase().hilo(M);
    expect([h.raiz, h.respuestas.length, h.respuestas[0].seq, h.respuestas[500].seq]).toEqual([{ id: M, seq: 5 }, 501, 6, 506]);
    expect(g.pasos[1]).toEqual(expect.arrayContaining([["eq", "hilo_de", M], ["gt", "seq", 0], ["order", "seq", { ascending: true }]]));
    expect(g.pasos[2]).toContainEqual(["gt", "seq", 505]);
  });
  it("si la raíz se borró: null, y las respuestas siguen", async () => {
    g.filas = [{ data: null, error: null }, { data: [{ seq: 6 }], error: null }];
    expect(await fuenteDeSupabase().hilo(M)).toEqual({ raiz: null, respuestas: [{ seq: 6 }] });
  });
  it("hilosDe", async () => {
    g.rpc.mockResolvedValue({ data: [fila, { ...fila, ultimo_seq: null, autores: [A] }], error: null });
    expect(await fuenteDeSupabase().hilosDe(C, 1, 9)).toEqual([leida, { ...leida, ultimo_seq: null, autores: [A] }]);
    expect(g.rpc.mock.calls).toEqual([["chat_hilos_de", { p_conv: C, p_desde: 1, p_hasta: 9 }]]);
  });
  it("misHilos: primero los que tienen respuestas nuevas, y dentro el más reciente", async () => {
    const h = (raiz_id: string, ultimo_seq: number, nuevas: number) => ({ ...fila, raiz_id, ultimo_seq, nuevas, sigo: true, leido_hasta: "3" });
    g.rpc.mockResolvedValue({ data: [h("a", 90, 0), h("b", 10, 1), h("c", 20, 4), h("d", 95, 0)], error: null });
    const r = await fuenteDeSupabase().misHilos();
    expect(r.map((x) => x.raiz_id)).toEqual(["c", "b", "d", "a"]);
    expect(r[0]).toMatchObject({ leido_hasta: 3, nuevas: 4, sigo: true });
  });
  it("marcar leído y seguir", async () => {
    const f = fuenteDeSupabase();
    await f.marcarHiloLeido(M, 9); await f.seguirHilo(M, false);
    expect(g.rpc.mock.calls).toEqual([["chat_marcar_hilo_leido", { p_raiz: M, p_hasta: 9 }], ["chat_seguir_hilo", { p_raiz: M, p_sigue: false }]]);
  });
});

describe("reacciones y archivos de unos mensajes", () => {
  it("sin mensajes no se pregunta", async () => { const f = fuenteDeSupabase(); expect([await f.reacciones([]), await f.adjuntos([])]).toEqual([[], []]); expect(g.pasos).toEqual([]); });
  it("en tandas de 100 ids sin repetir, con las columnas permitidas", async () => {
    await fuenteDeSupabase().reacciones([...Array.from({ length: 250 }, (_, i) => id(i)), id(0)]);
    expect(g.pasos.map((p) => (p.find((x) => Array.isArray(x) && x[0] === "in") as [string, string, string[]])[2].length)).toEqual([100, 100, 50]);
    expect(g.pasos[0]).toEqual(expect.arrayContaining(["chat_reacciones", ["select", COLUMNAS_DE_REACCION]]));
  });
  it("si una tanda llena la página, se pide lo que sigue", async () => {
    g.filas = [{ data: Array.from({ length: 500 }, () => ({ emoji: "👍" })), error: null }, { data: [{ emoji: "✅" }], error: null }];
    expect(await fuenteDeSupabase().reacciones([M])).toHaveLength(501);
    expect(g.pasos.map((p) => p.find((x) => Array.isArray(x) && x[0] === "range"))).toEqual([["range", 0, 499], ["range", 500, 999]]);
  });
  it("adjuntos: el tamaño, como número", async () => {
    g.filas = [{ data: [{ id: A, tamano: "10" }], error: null }];
    expect(await fuenteDeSupabase().adjuntos([M])).toEqual([{ id: A, tamano: 10 }]);
    expect(g.pasos[0]).toEqual(expect.arrayContaining(["chat_adjuntos", ["select", COLUMNAS_DE_ADJUNTO], ["in", "mensaje_id", [M]], ["order", "orden"]]));
  });
});

/** Las rutas y el almacén, de mentira: qué contesta cada dirección. Lo que se pidió queda en g.orden. */
type Pedido = [direccion: string, opciones: RequestInit];
const red = (contesta: Record<string, () => Response>) => {
  const f = vi.fn(async (...[u, i]: Pedido) => { const k = (i.method ?? "GET") + " " + u.split("?")[0]; g.orden.push(k); const r = contesta[k]; if (!r) throw new TypeError("red"); return r(); });
  vi.stubGlobal("fetch", f);
  return f;
};
const json = (x: unknown, status = 200) => () => new Response(JSON.stringify(x), { status });
const PASE = "http://almacen.test/x?token=1";

describe("archivos", () => {
  const RUTA = C + "/" + id(77) + ".png";
  const sube = (archivo: Blob, mas: object = {}, conv = C) => fuenteDeSupabase().subirArchivo(conv, archivo, { nombre: "../foto.html", tipo: "image/png", ...mas });
  const rutas = (mas: Record<string, () => Response> = {}) => red({ "POST /api/chat/archivo": json({ ruta: RUTA, token: "pase" }), "POST /api/chat/archivo/revisar": json({ ruta: RUTA, tipo: "image/png", tamano: "4" }), ...mas });
  const falla = (p: Promise<unknown>) => p.then(() => "ninguno", (e: ErrorDeChat) => [e.codigo, e.motivo]);
  it("pide el pase, sube con él y pide la revisión; el tipo y el tamaño son los que dijo el servidor", async () => {
    const f = rutas();
    const r = await sube(new Blob(["abc"], { type: "text/html" }), { ancho: 10.4, alto: 100_000 });
    expect(r).toEqual({ ruta: RUTA, nombre: "foto.html", tipo: "image/png", tamano: 4, ancho: 10, alto: null });
    expect(g.orden).toEqual(["POST /api/chat/archivo", "sube", "POST /api/chat/archivo/revisar"]);
    expect(f.mock.calls.map(([, i]) => JSON.parse(String(i.body)))).toEqual([{ conversacion_id: C, tipo: "image/png", tamano: 3 }, { ruta: RUTA }]);
    const [cubo, ruta, token, cuerpo, op] = g.subidas[0];
    expect([cubo, ruta, token, (cuerpo as Blob).type, await (cuerpo as Blob).text(), op]).toEqual(["chat-files", RUTA, "pase", "image/png", "abc", { contentType: "image/png", cacheControl: "0" }]);
  });
  it.each<[string, () => Promise<unknown>, string | undefined]>([
    ["html", () => sube(new Blob(["a"]), { tipo: "text/html" }), "tipo"], ["svg", () => sube(new Blob(["a"]), { tipo: "image/svg+xml" }), "tipo"], ["heic", () => sube(new Blob(["a"]), { tipo: "image/heic" }), "tipo"],
    ["vacío", () => sube(new Blob([])), "vacio"], ["de más de 25 MB", () => sube({ size: TAMANO_MAXIMO_DE_ARCHIVO + 1, type: "image/png" } as Blob), "tamano"],
    ["a algo que no es una conversación", () => sube(new Blob(["a"]), {}, "../otra"), undefined],
  ])("%s: no-valido, sin pedir nada", async (_n, f, motivo) => { const r = rutas(); expect(await falla(f())).toEqual(["no-valido", motivo]); expect(r).not.toHaveBeenCalled(); expect(g.subidas).toEqual([]); });
  it.each(["metadatos", "tipo", "cambio"])("si la revisión dice «%s», el error lo lleva", async (motivo) => {
    rutas({ "POST /api/chat/archivo/revisar": json({ error: "archivo-no-valido", codigo: "no-valido", motivo }, 422) });
    expect(await falla(sube(new Blob(["a"])))).toEqual(["no-valido", motivo]);
  });
  it("sin pase no se sube; si la subida falla no se pide la revisión", async () => {
    rutas({ "POST /api/chat/archivo": json({ codigo: "sin-permiso" }, 403) });
    expect(await codigo(sube(new Blob(["a"])))).toBe("sin-permiso");
    expect(g.subidas).toEqual([]);
    rutas(); g.orden = []; g.almacen = { data: null, error: { message: "Failed to fetch" } };
    expect(await codigo(sube(new Blob(["a"])))).toBe("sin-conexion");
    expect(g.orden).toEqual(["POST /api/chat/archivo", "sube"]);
  });
  it("descargar: pide el pase y baja los bytes, los dos sin caché", async () => {
    const f = red({ "GET /api/chat/archivo": json({ url: PASE }), "GET http://almacen.test/x": () => new Response("abc") });
    expect(await (await fuenteDeSupabase().descargarArchivo(RUTA)).text()).toBe("abc");
    expect(f.mock.calls.map(([u, i]) => [u, i.cache])).toEqual([["/api/chat/archivo?ruta=" + encodeURIComponent(RUTA), "no-store"], [PASE, "no-store"]]);
  });
  it.each<[string, Record<string, () => Response>, string, number]>([
    ["la base dice que no", { "GET /api/chat/archivo": json({ codigo: "sin-permiso" }, 404) }, "sin-permiso", 1], ["no viene dirección", { "GET /api/chat/archivo": json({}) }, "sin-conexion", 1],
    ["el pase caducó", { "GET /api/chat/archivo": json({ url: PASE }), "GET http://almacen.test/x": () => new Response("{}", { status: 400 }) }, "sin-conexion", 2], ["no hay red al bajar", { "GET /api/chat/archivo": json({ url: PASE }) }, "sin-conexion", 2],
  ])("descargar, si %s", async (_n, contesta, esperado, veces) => { const f = red(contesta); expect(await codigo(fuenteDeSupabase().descargarArchivo(RUTA))).toBe(esperado); expect(f).toHaveBeenCalledTimes(veces); });
  it("la fuente no fabrica pases ni enlaces, ni toca el almacén de otra forma que con el pase de subida", () => {
    const s = readFileSync("src/lib/chat/fuente-supabase.ts", "utf8");
    expect(s).toContain(".uploadToSignedUrl(");
    expect(s).not.toMatch(/createSigned|getPublicUrl|\.upload\(|\.download\(|upsert/);
  });
});

describe("buscar y saltar", () => {
  it("buscar: recorta, y pide lo que toca", async () => {
    g.rpc.mockResolvedValue({ data: [{ mensaje_id: M, seq: "9" }], error: null });
    const f = fuenteDeSupabase();
    expect(await f.buscar("  piso ")).toEqual([{ mensaje_id: M, seq: 9 }]);
    await f.buscar("piso", { conversacion_id: C, antes: 9, limite: 500 });
    expect(g.rpc.mock.calls).toEqual([
      ["chat_buscar", { p_texto: "piso", p_conv: null, p_antes: null, p_limite: 30 }], ["chat_buscar", { p_texto: "piso", p_conv: C, p_antes: 9, p_limite: 100 }],
    ]);
  });
  it("sin texto no se pregunta", async () => { expect(await fuenteDeSupabase().buscar("  ")).toEqual([]); expect(g.rpc).not.toHaveBeenCalled(); });
  it("mensajesAlrededor: antes, ese y después, en orden y solo la línea principal", async () => {
    g.filas = [{ data: [{ seq: "5" }, { seq: 4 }, { seq: 3 }], error: null }, { data: [{ seq: 6 }, { seq: "7" }], error: null }];
    expect((await fuenteDeSupabase().mensajesAlrededor(C, 5, 2)).map((m) => m.seq)).toEqual([3, 4, 5, 6, 7]);
    const linea = ["or", "hilo_de.is.null,tambien_al_canal.is.true"];
    expect(g.pasos[0]).toEqual(expect.arrayContaining([linea, ["lte", "seq", 5], ["limit", 3]]));
    expect(g.pasos[1]).toEqual(expect.arrayContaining([linea, ["gt", "seq", 5], ["limit", 2]]));
  });
});

describe("la vista de administrador: archivos", () => {
  const FALTA = { data: null, error: { code: "55000" } };
  /** `falta`: cuántas veces dice que falta el rastro del día cada función. */
  const base = (falta: Record<string, number> = {}, ruta: unknown = C + "/x.pdf") => {
    g.rpc.mockImplementation(async (fn: string) => {
      g.orden.push(fn);
      if (fn === "chat_admin_abrir") return { data: null, error: null };
      if ((falta[fn] ?? 0) > 0) { falta[fn]--; return FALTA; }
      return { data: fn === "chat_admin_adjuntos" ? [{ id: A, tamano: "5", borrado_en: "x" }] : ruta, error: null };
    });
    red({ "GET /api/chat/archivo": json({ url: PASE }), "GET http://almacen.test/x": () => new Response("a") });
  };
  const BAJA = ["GET /api/chat/archivo", "GET http://almacen.test/x"];
  it("abre un archivo dejando ANTES su rastro, y baja la ruta que dice la base", async () => {
    base();
    expect(await (await fuenteDeSupabase().admin.descargarArchivo(A)).text()).toBe("a");
    expect(g.orden).toEqual(["chat_admin_abrir_archivo", ...BAJA]);
    expect(g.rpc.mock.calls[0][1]).toEqual({ p_adjunto: A });
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("/api/chat/archivo?ruta=" + encodeURIComponent(C + "/x.pdf"));
  });
  it("lista también los borrados; si falta el rastro del día, lo deja y reintenta una vez", async () => {
    base({ chat_admin_adjuntos: 1 });
    expect(await fuenteDeSupabase().admin.adjuntos(C)).toEqual([{ id: A, tamano: 5, borrado_en: "x" }]);
    expect(g.orden).toEqual(["chat_admin_adjuntos", "chat_admin_abrir", "chat_admin_adjuntos"]);
  });
  it("si el día cambia entre listar y abrir, igual: una vez, con la conversación de ese archivo", async () => {
    base({ chat_admin_abrir_archivo: 1 });
    const f = fuenteDeSupabase();
    await f.admin.adjuntos(C); g.orden = [];
    await f.admin.descargarArchivo(A);
    expect(g.orden).toEqual(["chat_admin_abrir_archivo", "chat_admin_abrir", "chat_admin_abrir_archivo", ...BAJA]);
    expect(g.rpc.mock.calls.find((c) => c[0] === "chat_admin_abrir")?.[1]).toEqual({ p_conv: C });
  });
  it.each<[string, () => void]>([
    ["el rastro sigue faltando", () => base({ chat_admin_abrir_archivo: 9 })], ["no hay ruta", () => base({}, null)], ["la ruta no es un texto", () => base({}, [])],
    ["la base dice que no", () => { base(); g.rpc.mockResolvedValue({ data: null, error: { code: "42501" } }); }],
  ])("si %s, no se baja ni un byte", async (_n, prepara) => {
    prepara();
    expect(await codigo(fuenteDeSupabase().admin.descargarArchivo(A))).not.toBe("ninguno");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("parte 2 por las rutas", () => {
  it("reaccionar, y un envío con hilo y archivos viaja entero", async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify({ id: M, seq: 7, creado_en: "x" }))); vi.stubGlobal("fetch", f);
    const envio = { conversacion_id: C, id: M, cuerpo: "", hilo_de: A, tambien_al_canal: true, adjuntos: [{ ruta: C + "/x.png", nombre: "x", tipo: "image/png", tamano: 1 }] };
    await fuenteDeSupabase().reaccionar(M, "👍"); await fuenteDeSupabase().enviar(envio);
    expect(f.mock.calls.map(([u, i]) => [u, JSON.parse(String(i.body))])).toEqual([["/api/chat/mensaje", { accion: "reaccionar", id: M, emoji: "👍" }], ["/api/chat/enviar", envio]]);
  });
});

describe("fase 3 · 1B", () => {
  const pasos = (i: number) => g.pasos[i];
  it("fijados: los de la conversación con su mensaje; el que ya no se puede leer viene con null", async () => {
    g.filas = [{ data: [{ mensaje_id: M }, { mensaje_id: A }], error: null }, { data: [{ id: M, seq: "7" }], error: null }];
    expect(await fuenteDeSupabase().fijados(C)).toEqual([{ mensaje_id: M, mensaje: { id: M, seq: 7 } }, { mensaje_id: A, mensaje: null }]);
    expect(pasos(0)).toEqual(["chat_fijados", ["select", COLUMNAS_DE_FIJADO], ["eq", "conversacion_id", C], ["order", "fijado_en", { ascending: false }], ["order", "mensaje_id"], ["limit", 50]]);
    expect(pasos(1)).toEqual(expect.arrayContaining(["chat_mensajes", ["select", COLUMNAS_DE_MENSAJE], ["in", "id", [M, A]]]));
  });
  it("sin nada fijado, guardado ni que me toque no se piden mensajes", async () => {
    const f = fuenteDeSupabase();
    g.rpc.mockResolvedValue({ data: [], error: null });
    expect([await f.fijados(C), await f.guardados(), await f.actividad()]).toEqual([[], [], []]);
    expect(g.pasos.map((p) => p[0])).toEqual(["chat_fijados", "chat_guardados"]);
  });
  it("fijar va por la ruta del servidor; guardar y «hecho», directos a la base", async () => {
    const f = red({ "POST /api/chat/mensaje": json({ ok: true }) }), s = fuenteDeSupabase();
    await s.fijar(M, false);
    expect(JSON.parse(String(f.mock.calls[0][1].body))).toEqual({ accion: "fijar", id: M, fijar: false });
    expect(g.rpc).not.toHaveBeenCalled();
    await s.guardar(M, true); await s.guardadoHecho(M, false);
    expect(g.rpc.mock.calls).toEqual([["chat_guardar", { p_mensaje: M, p_guardar: true }], ["chat_guardado_hecho", { p_mensaje: M, p_hecho: false }]]);
    expect(f).toHaveBeenCalledTimes(1);
    g.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "chat: demasiados mensajes guardados" } });
    expect(await codigo(s.guardar(M, true))).toBe("no-valido");
  });
  it("guardados: todos, los hechos, los pendientes, y la página siguiente con la hora tal cual", async () => {
    const f = fuenteDeSupabase(), HORA = "2026-12-27T10:00:00.123456+00:00";
    await f.guardados(); await f.guardados({ hecho: true, limite: 5 }); await f.guardados({ hecho: false, antes: HORA });
    expect(pasos(0)).toEqual(["chat_guardados", ["select", COLUMNAS_DE_GUARDADO], ["order", "guardado_en", { ascending: false }], ["order", "mensaje_id"], ["limit", 50]]);
    expect(pasos(1)).toEqual(expect.arrayContaining([["not", "hecho_en", "is", null], ["limit", 5]]));
    expect(pasos(2)).toEqual(expect.arrayContaining([["is", "hecho_en", null], ["lt", "guardado_en", HORA]]));
  });
  it("buscarConFiltros: con un filtro basta; sin texto ni filtros no se pregunta", async () => {
    const f = fuenteDeSupabase();
    for (const nada of [{}, { texto: "  " }, { antes: 9 }, { conversacion_id: "", texto: "" }]) expect(await f.buscarConFiltros(nada)).toEqual([]);
    expect(g.rpc).not.toHaveBeenCalled();
    g.rpc.mockResolvedValue({ data: [{ mensaje_id: M, seq: "9", meta: { f: 1 } }], error: null });
    expect(await f.buscarConFiltros({ autor_id: A })).toEqual([{ mensaje_id: M, seq: 9, meta: { f: 1 } }]);
    await f.buscarConFiltros({ texto: " piso ", conversacion_id: C, desde: "2026-12-01T00:00:00Z", hasta: "2026-12-06T00:00:00Z", antes: 9, limite: 500 });
    expect(await codigo(f.buscarConFiltros({ desde: "ayer" }))).toBe("no-valido");
    expect(g.rpc.mock.calls.map((c) => c[1])).toEqual([
      { p_texto: null, p_conv: null, p_autor: A, p_desde: null, p_hasta: null, p_antes: null, p_limite: 30 }, { p_texto: "piso", p_conv: C, p_autor: null, p_desde: "2026-12-01T00:00:00Z", p_hasta: "2026-12-06T00:00:00Z", p_antes: 9, p_limite: 100 },
    ]);
  });
  it("actividad: cada cosa con su mensaje, que se pide una vez aunque salga en varias", async () => {
    g.rpc.mockResolvedValue({ data: [{ clase: "reaccion", mensaje_id: M, seq: "9" }, { clase: "reaccion", mensaje_id: M, seq: "9" }], error: null });
    g.filas = [{ data: [{ id: M, seq: "9" }], error: null }];
    const r = await fuenteDeSupabase().actividad({ antes: "x", limite: 7 });
    expect(r).toEqual(Array(2).fill({ clase: "reaccion", mensaje_id: M, seq: 9, mensaje: { id: M, seq: 9 } }));
    expect(g.rpc.mock.calls).toEqual([["chat_actividad", { p_antes: "x", p_limite: 7 }]]);
    expect(pasos(0)).toContainEqual(["in", "id", [M]]);
  });
  it("archivosDe: en orden, y la página siguiente desempata los que comparten hora", async () => {
    const f = fuenteDeSupabase(), HORA = "2026-12-27T10:00:00.123456+00:00";
    g.filas = [{ data: [{ id: A, tamano: "10" }], error: null }];
    expect(await f.archivosDe(C, { limite: 3 })).toEqual([{ id: A, tamano: 10 }]);
    expect(pasos(0)).toEqual(["chat_adjuntos", ["select", COLUMNAS_DE_ADJUNTO], ["eq", "conversacion_id", C], ["order", "creado_en", { ascending: false }], ["order", "mensaje_id"], ["order", "orden"], ["limit", 3]]);
    await f.archivosDe(C, { tras: { creado_en: HORA, mensaje_id: M, orden: 2 } });
    expect(pasos(1)).toContainEqual(["or", `creado_en.lt."${HORA}",and(creado_en.eq."${HORA}",mensaje_id.gt.${M}),and(creado_en.eq."${HORA}",mensaje_id.eq.${M},orden.gt.2)`]);
    const bien = { creado_en: HORA, mensaje_id: M, orden: 2 };
    for (const mal of [{ creado_en: 'x",id.gt.0' }, { creado_en: HORA + '"' }, { mensaje_id: "x)" }, { orden: 1.5 }]) expect(await codigo(f.archivosDe(C, { tras: { ...bien, ...mal } }))).toBe("no-valido");
    expect(g.pasos.filter((p) => p.some((x) => Array.isArray(x) && x[0] === "or"))).toHaveLength(1);
  });
});

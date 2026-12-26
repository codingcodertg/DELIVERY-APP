import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Res = { data: unknown; error: { code?: string; message?: string } | null };
type Canal = { tema: string; op: unknown; llega: (m: unknown) => void; estado: (s: string) => void };
const g = vi.hoisted(() => ({
  yo: "u" as string | null, rpc: vi.fn(), filas: [] as Res[], pasos: [] as unknown[][], canales: [] as Canal[], quitados: 0, orden: [] as string[], creados: 0,
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => {
  g.creados++;
  const consulta = (tabla: string) => {
    const pasos: unknown[] = [tabla];
    g.pasos.push(pasos);
    const q: Record<string, unknown> = { then: (ok: (r: Res) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(g.filas.shift() ?? { data: [], error: null }).then(ok, ko) };
    for (const f of ["select", "eq", "is", "or", "lt", "gt", "order", "limit", "maybeSingle"]) q[f] = (...a: unknown[]) => { pasos.push([f, ...a]); return q; };
    return q;
  };
  return {
    auth: { getSession: async () => ({ data: { session: g.yo ? { user: { id: g.yo } } : null } }) },
    rpc: g.rpc, from: consulta, realtime: { setAuth: async () => { g.orden.push("setAuth"); } },
    channel: (tema: string, op: unknown) => {
      g.orden.push("channel");
      const c = { tema, op } as Canal;
      const api = { on: (_t: string, _f: unknown, f: Canal["llega"]) => { c.llega = f; return api; }, subscribe: (f: Canal["estado"]) => { c.estado = f; return api; } };
      g.canales.push(c);
      return api;
    },
    removeChannel: async () => { g.quitados++; return "ok"; },
  };
} }));

import { ACCESO_CERRADO, COLUMNAS_DE_MIEMBRO, ErrorDeChat } from "./contrato";
import { fuenteDeSupabase, leeSenal } from "./fuente-supabase";

const id = (n: number) => "00000000-0000-0000-0000-" + String(n).padStart(12, "0");
const C = id(1), M = id(2), A = id(3);
const ABIERTO = { puedo: true, aviso_aceptado: true, para_todos: false, soy_admin: false, vista_admin: false };
const codigo = (p: Promise<unknown>) => p.then(() => "ninguno", (e) => (e instanceof ErrorDeChat ? e.codigo : "otro"));
const ratito = () => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  Object.assign(g, { yo: A, filas: [], pasos: [], canales: [], quitados: 0, orden: [], creados: 0 });
  g.rpc.mockReset().mockResolvedValue({ data: [ABIERTO], error: null });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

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
  it("tras aceptar el aviso se vuelve a preguntar", async () => {
    const f = fuenteDeSupabase();
    await f.acceso(); await f.aceptarAviso(); await f.acceso();
    expect(g.rpc.mock.calls.map((c) => c[0])).toEqual(["chat_mi_acceso", "chat_aceptar_aviso", "chat_mi_acceso"]);
  });
  it("crear la fuente no crea ningún cliente", () => { fuenteDeSupabase(); expect(g.creados).toBe(0); });
});

describe("la forma de la señal", () => {
  it("deja pasar las tres, solo con sus campos", () => {
    expect(leeSenal({ t: "mensaje", c: C, m: M, s: "7", a: A, x: 1, cuerpo: "no" })).toEqual({ t: "mensaje", c: C, m: M, s: 7, a: A, x: 1 });
    expect(leeSenal({ t: "mensaje", c: C, m: M, s: 7, a: null, x: 2 })).toEqual({ t: "mensaje", c: C, m: M, s: 7, a: null });
    expect(leeSenal({ t: "cambio", c: C, m: M })).toEqual({ t: "cambio", c: C, m: M });
    expect(leeSenal({ t: "conversacion", c: C, m: M })).toEqual({ t: "conversacion", c: C });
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
  it("abrirDirecto devuelve el id", async () => { contesta(200, JSON.stringify({ id: C })); expect(await fuenteDeSupabase().abrirDirecto([A])).toBe(C); });
  it.each([
    [409, '{"codigo":"ya-existe"}', "ya-existe"], [403, '{"codigo":"falta-aviso"}', "falta-aviso"], [401, '{"error":"x"}', "sin-permiso"], [429, "{}", "muy-seguido"],
    [404, "<html>", "no-disponible"], [503, '{"error":"service_unavailable"}', "sin-conexion"], [400, '{"codigo":"toString"}', "no-valido"], [200, "<html>", "sin-conexion"],
  ])("respuesta %i %s → %s", async (estado, cuerpo, esperado) => { contesta(estado, cuerpo); expect(await codigo(fuenteDeSupabase().borrar(M))).toBe(esperado); });
  it("sin red: sin-conexion", async () => { vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("red"); })); expect(await codigo(fuenteDeSupabase().unirse(C))).toBe("sin-conexion"); });
});

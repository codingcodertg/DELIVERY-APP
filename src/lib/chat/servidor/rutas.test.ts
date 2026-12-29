import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Las tres rutas con todo lo de fuera simulado: la base (con la sesión y con la llave de servicio), el POST de la señal,
// el envío al teléfono y `after`. Nada sale de aquí.
type Respuesta = { data: unknown; error: { code: string; message: string; details?: string } | null };
type Consulta = { quien: "sesion" | "servicio"; tabla: string; op: string; columnas?: string };
const g = vi.hoisted(() => ({
  sesion: true, token: "", libre: true, limites: [] as { clave: string; max: number; usuario?: string }[],
  rpc: [] as { quien: string; fn: string; args: Record<string, unknown> }[], consultas: [] as Consulta[],
  respuesta: { data: null, error: null } as Respuesta, miembro: { data: true, error: null } as Respuesta, avisar: { data: [], error: null } as Respuesta, tablas: {} as Record<string, unknown>, falla: {} as Record<string, boolean>,
  despues: [] as (() => Promise<void>)[], sinAfter: false,
}));

function cliente(quien: "sesion" | "servicio") {
  return {
    auth: { getSession: async () => ({ data: { session: { access_token: g.token } } }) },
    rpc: async (fn: string, args: Record<string, unknown>) => { g.rpc.push({ quien, fn, args }); return fn === "chat_a_quien_avisar" ? g.avisar : fn === "chat_es_miembro" ? g.miembro : g.respuesta; },
    from: (tabla: string) => {
      const c: Consulta = { quien, tabla, op: "select" };
      g.consultas.push(c);
      const da = () => (g.falla[tabla] ? { data: null, error: { code: "XX000" } } : { data: g.tablas[tabla] ?? null, error: null });
      let filtro: string[] | null = null;
      const q: Record<string, unknown> = {
        in: (_c: string, ids: string[]) => { filtro = ids; return q; }, maybeSingle: async () => da(),
        then: (ok: (r: unknown) => unknown) => {
          const r = da();
          if (Array.isArray(r.data) && filtro) r.data = (r.data as { id?: string; user_id?: string }[]).filter((f) => filtro!.includes(f.user_id ?? f.id ?? ""));
          return Promise.resolve(r).then(ok);
        },
      };
      for (const f of ["eq", "is"]) q[f] = () => q;
      q.select = (columnas: string) => { c.columnas = columnas; return q; };
      for (const f of ["insert", "update", "upsert", "delete"]) q[f] = () => { c.op = f; return q; };
      return q;
    },
  };
}
vi.mock("next/server", async (real) => ({
  ...(await real<typeof import("next/server")>()),
  after: (f: () => Promise<void>) => { if (g.sinAfter) throw new Error("fuera de una petición"); g.despues.push(f); },
}));
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => (g.sesion
  ? { ok: true, user: { id: "00000000-0000-0000-0000-0000000000a0" }, supabase: cliente("sesion") }
  : { ok: false, response: new Response(JSON.stringify({ error: "Not signed in." }), { status: 401 }) }) }));
vi.mock("@/lib/rate-limit", () => ({
  limita: async (_r: Request, o: { clave: string; max: number; usuario?: string }) => { g.limites.push(o); return g.libre ? { ok: true } : { ok: false, reset: Date.now() / 1000 + 30 }; },
  respuesta429: () => new Response(null, { status: 429, headers: { "Retry-After": "30" } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => cliente("servicio") }));
const push = vi.hoisted(() => ({ enviaAPersona: vi.fn(async (_a: unknown, _uid: string, _m: Record<string, unknown>) => ({ canal: null, enviados: 0 })) }));
vi.mock("@/lib/push-de-avisos-servidor", () => push);

import { POST as conversacion } from "@/app/api/chat/conversacion/route";
import { POST as enviar } from "@/app/api/chat/enviar/route";
import { POST as mensaje } from "@/app/api/chat/mensaje/route";
import { ESPERA_ANTES_DE_AVISAR_MS, ESPERA_ANTES_DE_REINTENTAR_MS, avisaSiNoLoVio } from "./avisos";

const YO = "00000000-0000-0000-0000-0000000000a0", ANA = "00000000-0000-0000-0000-0000000000a1", LUIS = "00000000-0000-0000-0000-0000000000a2";
const C = "00000000-0000-0000-0000-0000000000c1", M = "00000000-0000-0000-0000-0000000000d1";
const RAIZ = "00000000-0000-0000-0000-0000000000e1";
const TEXTO = "texto que no debe salir";
const token = (metodo: string) => "e30." + btoa(JSON.stringify({ amr: [{ method: metodo, timestamp: 1 }] })) + ".firma";
const pide = (cuerpo: unknown) => new Request("http://x/api/chat", { method: "POST", body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo) });
const ENVIO = { conversacion_id: C, id: M, cuerpo: TEXTO, menciones: [ANA] };
const red = vi.fn(async (_u: string, _i: RequestInit) => new Response(null, { status: 202 }));
const senales = () => red.mock.calls.map(([, i]) => JSON.parse(String(i.body)).messages as { topic: string; event: string; private: boolean; payload: Record<string, unknown> }[]);
const errores = vi.spyOn(console, "error").mockImplementation(() => undefined);

beforeEach(() => {
  Object.assign(g, { sesion: true, token: token("password"), libre: true, limites: [], rpc: [], consultas: [], falla: {}, despues: [], sinAfter: false });
  g.respuesta = { data: [{ mensaje_id: M, mensaje_seq: 7, enviado_en: "2026-12-26T00:00:00Z", senal: [YO, ANA, LUIS] }], error: null };
  g.avisar = { data: [ANA, LUIS], error: null };
  g.tablas = {
    chat_mensajes: { conversacion_id: C, autor_nombre: "Persona Uno", cuerpo: TEXTO, borrado_en: null }, chat_conversaciones: { tipo: "canal", nombre: "ventas", privado: false },
    chat_miembros: [{ user_id: YO, leido_hasta: 7 }, { user_id: ANA, leido_hasta: 6 }, { user_id: LUIS, leido_hasta: "6" }],
    chat_ajustes: { activo: true, piloto: [] }, profiles: [{ id: YO, language: "es" }, { id: ANA, language: "es" }, { id: LUIS, language: "en" }],
  };
  red.mockClear(); red.mockImplementation(async () => new Response(null, { status: 202 }));
  push.enviaAPersona.mockClear(); errores.mockClear();
  vi.stubGlobal("fetch", red);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://base.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-falsa");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

const RUTAS = [
  ["enviar", enviar, ENVIO, 60], ["mensaje", mensaje, { accion: "borrar", id: M }, 30], ["conversacion", conversacion, { accion: "unirse", conversacion_id: C }, 30],
] as const;

describe.each(RUTAS)("la puerta de %s", (_n, ruta, bueno, max) => {
  const nada = () => { expect(g.rpc).toEqual([]); expect(g.consultas).toEqual([]); expect(red).not.toHaveBeenCalled(); expect(g.despues).toEqual([]); };
  it("sin sesión: 401 y nada", async () => { g.sesion = false; expect((await ruta(pide(bueno))).status).toBe(401); nada(); });
  it.each(["magiclink", "otp"])("en «Cambiar usuario» (%s): 403 sin tocar la base, ni la del tope", async (m) => {
    g.token = token(m);
    const r = await ruta(pide(bueno));
    expect([r.status, (await r.json()).codigo]).toEqual([403, "no-disponible"]);
    nada(); expect(g.limites).toEqual([]);
  });
  it.each([["que no es JSON", "{"], ["vacía", {}], ["nula", "null"]])("entrada %s: 400", async (_x, malo) => {
    const r = await ruta(pide(malo));
    expect([r.status, (await r.json()).codigo]).toEqual([400, "no-valido"]);
    nada();
  });
  it("al pasar el tope, por persona: 429 y nada", async () => {
    g.libre = false;
    const r = await ruta(pide(bueno));
    expect([r.status, r.headers.get("Retry-After"), (await r.json()).codigo]).toEqual([429, "30", "muy-seguido"]);
    expect(g.limites).toMatchObject([{ max, ventanaSeg: 60, usuario: YO }]);
    nada();
  });
  it.each([
    ["42501", "chat: falta aceptar el aviso", 403, "falta-aviso"], ["42501", "chat: no eres miembro", 403, "sin-permiso"],
    ["42501", "chat: no disponible para esta cuenta", 403, "no-disponible"],
    ["22023", "chat: conversacion archivada", 400, "no-valido"], ["PGRST202", "no function", 404, "no-disponible"], ["XX000", TEXTO, 500, "sin-conexion"],
  ])("la base dice %s «%s» → %i %s, sin su texto en la respuesta ni en el log", async (code, message, estado, codigo) => {
    g.respuesta = { data: null, error: { code, message, details: TEXTO } };
    const r = await ruta(pide(bueno)), cuerpo = await r.json();
    expect([r.status, cuerpo.codigo]).toEqual([estado, codigo]);
    expect(JSON.stringify(cuerpo)).not.toContain(message);
    expect(JSON.stringify(errores.mock.calls)).not.toContain(TEXTO);
    expect(red).not.toHaveBeenCalled(); expect(g.despues).toEqual([]);
  });
});

describe("enviar", () => {
  it("escribe con la sesión, y solo con ella; responde el mensaje guardado", async () => {
    const r = await enviar(pide(ENVIO));
    expect([r.status, await r.json()]).toEqual([200, { id: M, seq: 7, creado_en: "2026-12-26T00:00:00Z" }]);
    expect(g.rpc).toEqual([{ quien: "sesion", fn: "chat_enviar", args: { p_conv: C, p_cuerpo: TEXTO, p_id: M, p_menciones: [ANA] } }]);
  });
  it("la respuesta nunca dice a quién le suena, ni aunque la base lo devolviera", async () => {
    g.respuesta = { data: [{ mensaje_id: M, mensaje_seq: 7, enviado_en: "x", senal: [YO, ANA, LUIS], avisar: [ANA] }], error: null };
    const cuerpo = await (await enviar(pide({ ...ENVIO, menciones: [] }))).json();
    expect(Object.keys(cuerpo).sort()).toEqual(["creado_en", "id", "seq"]);
    for (const x of [ANA, LUIS]) expect(JSON.stringify(cuerpo)).not.toContain(x);
  });
  it("la señal: un POST, un tema privado por persona, solo ids, y x solo para quien se menciona", async () => {
    await enviar(pide(ENVIO));
    expect(red).toHaveBeenCalledTimes(1);
    expect(red.mock.calls[0][0]).toBe("http://base.test/realtime/v1/api/broadcast");
    const de = (a: string, x?: 1) => ({ topic: "chat:u:" + a, event: "chat", private: true, payload: { t: "mensaje", c: C, m: M, s: 7, a: YO, ...(x ? { x } : {}) } });
    expect(senales()[0]).toEqual([de(YO), de(ANA, 1), de(LUIS)]);
    expect(String(red.mock.calls[0][1].body)).not.toContain(TEXTO);
  });
  it("Authorization solo si la llave tiene forma de JWT", async () => {
    await enviar(pide(ENVIO));
    expect(red.mock.calls[0][1].headers).toEqual({ "content-type": "application/json", apikey: "llave-falsa" });
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "a.b.c");
    await enviar(pide(ENVIO));
    expect(red.mock.calls[1][1].headers).toMatchObject({ apikey: "a.b.c", authorization: "Bearer a.b.c" });
  });
  it.each([
    ["la señal no conecta", () => red.mockRejectedValue(new Error("red"))], ["la señal contesta 500", () => red.mockResolvedValue(new Response(null, { status: 500 }))],
    ["no hay llave", () => vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "")], ["after no está", () => { g.sinAfter = true; }],
  ])("si %s, responde bien igual", async (_n, rompe) => { rompe(); expect((await enviar(pide(ENVIO))).status).toBe(200); });
  it("sin nada de la parte 2, los argumentos son exactamente los de siempre", async () => {
    await enviar(pide({ ...ENVIO, hilo_de: null, tambien_al_canal: false, adjuntos: [] }));
    expect(JSON.stringify(g.rpc[0].args)).toBe(JSON.stringify({ p_conv: C, p_cuerpo: TEXTO, p_id: M, p_menciones: [ANA] }));
  });
  it("una respuesta de hilo: a la base y en la señal (h, y k si va también al canal)", async () => {
    await enviar(pide({ ...ENVIO, hilo_de: RAIZ }));
    await enviar(pide({ ...ENVIO, hilo_de: RAIZ, tambien_al_canal: true }));
    const base = { p_conv: C, p_cuerpo: TEXTO, p_id: M, p_menciones: [ANA], p_hilo_de: RAIZ };
    expect(g.rpc.map((x) => x.args)).toEqual([base, { ...base, p_tambien_al_canal: true }]);
    const s = { t: "mensaje", c: C, m: M, s: 7, a: YO, h: RAIZ };
    expect(senales().map((l) => l.map((m) => m.payload))).toEqual([[s, { ...s, x: 1 }, s], [{ ...s, k: 1 }, { ...s, x: 1, k: 1 }, { ...s, k: 1 }]]);
  });
  it("solo archivos: van a la base con sus claves y nada más, y ni la señal ni la respuesta dicen nada de ellos", async () => {
    const a = { ruta: `${C}/${RAIZ}.pdf`, nombre: "nombre-reservado.pdf", tipo: "application/pdf", tamano: 10 };
    const r = await enviar(pide({ conversacion_id: C, id: M, cuerpo: "", adjuntos: [{ ...a, ancho: null, subido_por: ANA }] }));
    expect(g.rpc[0].args).toEqual({ p_conv: C, p_cuerpo: "", p_id: M, p_menciones: [], p_adjuntos: [a] });
    expect(JSON.stringify([red.mock.calls, await r.json()])).not.toContain("reservado");
  });
  it("órdenes y rutas compartidas: van en p_meta con tipo e ids; ni la señal, ni el registro de errores, ni la respuesta dicen nada", async () => {
    const orden = { t: "orden", id: RAIZ }, r = await enviar(pide({ ...ENVIO, registros: [{ ...orden, factura: "reservada" }] }));
    expect(g.rpc[0].args).toEqual({ p_conv: C, p_cuerpo: TEXTO, p_id: M, p_menciones: [ANA], p_meta: { registros: [orden] } });
    expect(JSON.stringify([red.mock.calls, errores.mock.calls, await r.json()])).not.toContain(RAIZ);
    g.rpc = [];
    expect((await enviar(pide({ ...ENVIO, registros: [orden, { t: "orden", id: "x" }] }))).status).toBe(400);
    expect(g.rpc).toEqual([]);
  });
  it("un archivo de otra conversación no llega a la base", async () => {
    const r = await enviar(pide({ ...ENVIO, adjuntos: [{ ruta: `${RAIZ}/${M}.pdf`, nombre: "a", tipo: "application/pdf", tamano: 1 }] }));
    expect([r.status, g.rpc.length]).toEqual([400, 0]);
  });
  it("un reintento (la base no devuelve a nadie) no señala ni avisa", async () => {
    g.respuesta = { data: [{ mensaje_id: M, mensaje_seq: 7, enviado_en: "x", senal: [] }], error: null };
    expect((await enviar(pide(ENVIO))).status).toBe(200);
    expect(red).not.toHaveBeenCalled(); expect(g.despues).toEqual([]);
  });
});

describe("el aviso al teléfono", () => {
  const corre = async (mas: object = {}) => {
    vi.useFakeTimers();
    await enviar(pide({ ...ENVIO, ...mas }));
    expect(g.despues).toHaveLength(1);
    const p = g.despues[0]();
    await vi.advanceTimersByTimeAsync(ESPERA_ANTES_DE_AVISAR_MS - 1);
    expect(push.enviaAPersona).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    return push.enviaAPersona.mock.calls.map((c) => c[1]);
  };
  it("espera, y va exactamente a quien dijo la base; nada se escribe en la campana", async () => {
    expect(await corre()).toEqual([ANA, LUIS]);
    expect(push.enviaAPersona.mock.calls[0][2]).toEqual({
      title: "Persona Uno · #ventas", body: TEXTO, neutro: expect.not.objectContaining({ body: TEXTO }), url: `/home/chat?c=${C}&m=${M}`, tag: "chat:" + C, data: { kind: "chat", c: C, m: M },
    });
    expect(g.consultas.filter((c) => c.op !== "select" || c.tabla === "notifications")).toEqual([]);
    expect(g.rpc.filter((x) => x.quien === "servicio")).toEqual([{ quien: "servicio", fn: "chat_a_quien_avisar", args: { p_mensaje: M } }]);
  });
  const salieron = () => push.enviaAPersona.mock.calls.map((c) => c[2] as { title: string; body: string });
  const correNeutro = async () => {
    vi.useFakeTimers();
    const p = avisaSiNoLoVio({ conversacion_id: C, mensaje_id: M, seq: 7 }, "neutro");
    await vi.advanceTimersByTimeAsync(ESPERA_ANTES_DE_AVISAR_MS);
    await p;
  };
  it("con «neutro», de un directo no sale ni el autor ni el texto, y ni siquiera se leen; cada quien en su idioma", async () => {
    g.tablas.chat_conversaciones = { tipo: "directo", nombre: null, privado: true };
    await correNeutro();
    expect(JSON.stringify(salieron())).not.toMatch(new RegExp(TEXTO + "|Persona Uno"));
    expect(salieron().map((m) => [m.title, m.body])).toEqual([["iFloor Chat", "Mensaje nuevo en iFloor Chat"], ["iFloor Chat", "New message in iFloor Chat"]]);
    expect(g.consultas.filter((c) => c.quien === "servicio" && c.tabla === "chat_mensajes").map((c) => c.columnas)).toEqual(["borrado_en"]);
  });
  it.each([["privado", true], ["que no se sabe si es privado", undefined]])("con «neutro», de un canal %s no sale su nombre", async (_n, privado) => {
    g.tablas.chat_conversaciones = { tipo: "canal", nombre: "recorte-secreto", privado };
    await correNeutro();
    expect(salieron()).toHaveLength(2);
    expect(JSON.stringify(salieron())).not.toContain("recorte-secreto");
    expect(g.consultas.find((c) => c.tabla === "chat_conversaciones")?.columnas).toContain("privado");
  });
  it("si no se puede leer el idioma, suena igual y en inglés", async () => {
    g.falla.profiles = true;
    g.tablas.chat_mensajes = { autor_nombre: "Persona Uno", cuerpo: "", borrado_en: null };
    expect(await corre()).toEqual([ANA, LUIS]);
    expect(salieron().map((m) => m.body)).toEqual(["Sent a file", "Sent a file"]);
  });
  it("con «texto» lleva autor y principio", async () => {
    vi.useFakeTimers();
    const p = avisaSiNoLoVio({ conversacion_id: C, mensaje_id: M, seq: 7 }, "texto");
    await vi.advanceTimersByTimeAsync(ESPERA_ANTES_DE_AVISAR_MS);
    await p;
    expect(salieron()[0]).toMatchObject({ title: "Persona Uno · #ventas", body: TEXTO });
  });
  it("de un mensaje que nació con formato, sin sus marcas; de uno de antes o de un bot, tal cual", async () => {
    const cuerpo = "*Hola* a todos\n- [la lista](https://ejemplo.test/a)\n- 2*3*4";
    for (const [meta, body] of [[{ f: 1 }, "Hola a todos • la lista • 2*3*4"], [{}, cuerpo.replace(/\n/g, " ")], [null, cuerpo.replace(/\n/g, " ")]] as const) {
      push.enviaAPersona.mockClear(); g.despues = []; g.consultas = [];
      g.tablas.chat_mensajes = { autor_nombre: "Persona Uno", cuerpo, meta, borrado_en: null };
      expect(await corre()).toEqual([ANA, LUIS]);
      expect(salieron().map((m) => m.body)).toEqual([body, body]);
      expect(g.consultas.find((c) => c.quien === "servicio" && c.tabla === "chat_mensajes")?.columnas).toBe("autor_nombre, cuerpo, meta, borrado_en");
    }
  });
  it("solo a quien está en la lista, aunque haya más miembros sin leer", async () => { g.avisar = { data: [LUIS], error: null }; expect(await corre()).toEqual([LUIS]); });
  it.each([["vacía", { data: [], error: null }], ["que no se pudo leer", { data: null, error: { code: "42883", message: "" } }]])("con la lista %s, nadie", async (_n, lista) => {
    g.avisar = lista as Respuesta;
    expect(await corre()).toEqual([]);
  });
  it("quien ya lo leyó no suena", async () => {
    g.tablas.chat_miembros = [{ user_id: ANA, leido_hasta: 7 }, { user_id: LUIS, leido_hasta: 6 }];
    expect(await corre()).toEqual([LUIS]);
  });
  it("quien ya no es miembro tampoco", async () => { g.tablas.chat_miembros = [{ user_id: ANA, leido_hasta: 0 }]; expect(await corre()).toEqual([ANA]); });
  it("un mensaje ya borrado no suena", async () => { g.tablas.chat_mensajes = { autor_nombre: "P", cuerpo: "x", borrado_en: "2026-12-26" }; expect(await corre()).toEqual([]); });
  describe("de una respuesta de hilo", () => {
    const hilo = { hilo_de: RAIZ };
    beforeEach(() => { g.tablas.chat_hilos_seguidos = []; });
    it("abre la conversación en ese mensaje, y lo enseña", async () => {
      g.tablas.chat_conversaciones = { tipo: "directo", nombre: null, privado: true };
      await corre(hilo);
      expect(push.enviaAPersona.mock.calls[0][2]).toEqual({
        title: "Persona Uno", body: TEXTO, neutro: { title: "iFloor Chat", body: "Mensaje nuevo en iFloor Chat" }, url: `/home/chat?c=${C}&m=${M}`, tag: "chat:" + C, data: { kind: "chat", c: C, m: M },
      });
    });
    it("cuenta el puntero del hilo: haber leído más abajo en el canal no es haberla leído", async () => {
      g.tablas.chat_miembros = [{ user_id: ANA, leido_hasta: 99 }, { user_id: LUIS, leido_hasta: 0 }];
      g.tablas.chat_hilos_seguidos = [{ user_id: ANA, leido_hasta: 6 }, { user_id: LUIS, leido_hasta: "7" }];
      expect(await corre(hilo)).toEqual([ANA]);
    });
    it("si salió también al canal, vale haberla leído en cualquiera de los dos", async () => {
      g.tablas.chat_miembros = [{ user_id: ANA, leido_hasta: 7 }, { user_id: LUIS, leido_hasta: 0 }];
      expect(await corre({ ...hilo, tambien_al_canal: true })).toEqual([LUIS]);
    });
    it("a quien ya no es miembro no, aunque siga el hilo", async () => {
      g.tablas.chat_miembros = [{ user_id: LUIS, leido_hasta: 0 }];
      g.tablas.chat_hilos_seguidos = [{ user_id: ANA, leido_hasta: 0 }];
      expect(await corre(hilo)).toEqual([LUIS]);
    });
    it("si no se puede leer el puntero, no suena", async () => { g.falla.chat_hilos_seguidos = true; expect(await corre(hilo)).toEqual([]); });
  });
  it("fuera de un hilo no se pregunta por los hilos", async () => { await corre(); expect(g.consultas.some((c) => c.tabla === "chat_hilos_seguidos")).toBe(false); });
  it("si no se puede comprobar, no suena", async () => { g.falla.chat_miembros = true; expect(await corre()).toEqual([]); });
  it("que falle uno no calla a los demás ni lanza", async () => { push.enviaAPersona.mockRejectedValueOnce(new Error("x")); expect(await corre()).toEqual([ANA, LUIS]); });
  describe("si no llegó por un hipo, un segundo intento y ninguno más", () => {
    const sale = (r: object) => push.enviaAPersona.mockResolvedValueOnce({ canal: "web", enviados: 0, ...r } as never);
    const avisa = async () => {
      vi.useFakeTimers();
      const p = avisaSiNoLoVio({ conversacion_id: C, mensaje_id: M, seq: 7 });
      await vi.advanceTimersByTimeAsync(ESPERA_ANTES_DE_AVISAR_MS + ESPERA_ANTES_DE_REINTENTAR_MS - 1);
      const antes = push.enviaAPersona.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      await p;
      return { antes, a: push.enviaAPersona.mock.calls.map((c) => c[1]) };
    };
    it("solo a quien no le llegó, con el mismo aviso", async () => {
      sale({ temporales: 1 }); sale({ enviados: 1 }); sale({ temporales: 1 });
      expect(await avisa()).toEqual({ antes: 2, a: [ANA, LUIS, ANA] });
      expect(push.enviaAPersona.mock.calls[2][2]).toEqual(push.enviaAPersona.mock.calls[0][2]);
    });
    it("no se repite si llegó a algún aparato, si el fallo no es de los que pasan o si la base falló", async () => {
      sale({ enviados: 1, temporales: 1 }); sale({});
      expect((await avisa()).a).toEqual([ANA, LUIS]);
      push.enviaAPersona.mockClear();
      sale({ temporales: 1, dudosos: 1 }); sale({ dudosos: 1 }); // pudo llegar a uno: repetirlo sería doble
      expect((await avisa()).a).toEqual([ANA, LUIS]);
      push.enviaAPersona.mockClear();
      push.enviaAPersona.mockRejectedValueOnce(new Error("x")).mockRejectedValueOnce(new Error("x"));
      expect((await avisa()).a).toEqual([ANA, LUIS]);
    });
  });
});

describe("mensaje", () => {
  beforeEach(() => { g.respuesta = { data: [YO, ANA], error: null }; });
  it.each([
    [{ accion: "editar", id: M, cuerpo: TEXTO }, "chat_editar", { p_id: M, p_cuerpo: TEXTO, p_menciones: null }],
    [{ accion: "borrar", id: M }, "chat_borrar", { p_id: M }],
  ])("%o: con la sesión, y señala el cambio con ids", async (cuerpo, fn, args) => {
    expect((await mensaje(pide(cuerpo))).status).toBe(200);
    expect(g.rpc).toEqual([{ quien: "sesion", fn, args }]);
    expect(g.consultas.every((c) => c.quien === "sesion")).toBe(true);
    expect(senales()[0].map((m) => [m.topic, m.payload])).toEqual([YO, ANA].map((u) => ["chat:u:" + u, { t: "cambio", c: C, m: M }]));
    expect(g.despues).toEqual([]);
  });
  it("reaccionar: con la sesión, señala con r y no avisa al teléfono", async () => {
    const r = await mensaje(pide({ accion: "reaccionar", id: M, emoji: "👍" }));
    expect([r.status, await r.json()]).toEqual([200, { ok: true }]);
    expect(g.rpc).toEqual([{ quien: "sesion", fn: "chat_reaccionar", args: { p_mensaje: M, p_emoji: "👍" } }]);
    expect(senales()[0].map((m) => [m.topic, m.payload])).toEqual([YO, ANA].map((u) => ["chat:u:" + u, { t: "cambio", c: C, m: M, r: 1 }]));
    expect(g.despues).toEqual([]);
  });
  it.each([
    ["42501", "chat: no eres miembro", 403, "sin-permiso"], ["22023", "chat: demasiadas reacciones distintas", 400, "no-valido"], ["PGRST202", "sin la 443", 404, "no-disponible"],
  ])("reaccionar, y la base dice %s «%s»: %i %s, sin señal", async (code, message, estado, codigo) => {
    g.respuesta = { data: null, error: { code, message } };
    const r = await mensaje(pide({ accion: "reaccionar", id: M, emoji: "👍" }));
    expect([r.status, (await r.json()).codigo]).toEqual([estado, codigo]);
    expect(red).not.toHaveBeenCalled();
  });
  it("reaccionar con una palabra: 400 sin tocar la base", async () => {
    expect((await mensaje(pide({ accion: "reaccionar", id: M, emoji: "hola" }))).status).toBe(400);
    expect(g.rpc).toEqual([]);
  });
  it.each([true, false])("fijar (%s): con la sesión, señala la lista de la conversación y no avisa al teléfono", async (fijar) => {
    const r = await mensaje(pide({ accion: "fijar", id: M, fijar }));
    expect([r.status, await r.json()]).toEqual([200, { ok: true }]);
    expect(g.rpc).toEqual([{ quien: "sesion", fn: "chat_fijar", args: { p_mensaje: M, p_fijar: fijar } }]);
    expect(senales()[0].map((m) => [m.topic, m.payload])).toEqual([YO, ANA].map((u) => ["chat:u:" + u, { t: "fijados", c: C }]));
    expect(g.despues).toEqual([]);
  });
  it.each([
    ["42501", "chat: aqui solo escribe el admin", 403, "sin-permiso"], ["22023", "chat: demasiados mensajes fijados", 400, "no-valido"], ["PGRST202", "sin la 451", 404, "no-disponible"],
  ])("fijar, y la base dice %s «%s»: %i %s, sin señal", async (code, message, estado, codigo) => {
    g.respuesta = { data: null, error: { code, message } };
    const r = await mensaje(pide({ accion: "fijar", id: M, fijar: true }));
    expect([r.status, (await r.json()).codigo]).toEqual([estado, codigo]);
    expect(red).not.toHaveBeenCalled();
  });
  it("si la base no devuelve a nadie, no se señala", async () => {
    g.respuesta = { data: [], error: null };
    expect((await mensaje(pide({ accion: "borrar", id: M }))).status).toBe(200);
    expect(red).not.toHaveBeenCalled();
  });
});

describe("conversacion", () => {
  beforeEach(() => { g.respuesta = { data: null, error: null }; g.miembro = { data: true, error: null }; });
  const a = () => senales()[0].map((m) => m.topic.slice(7)).sort();
  it.each([
    [{ accion: "abrir_directo", otros: [ANA] }, "chat_abrir_directo", { p_otros: [ANA] }, C],
    [{ accion: "crear_canal", nombre: "Ventas", privado: true, miembros: [ANA] }, "chat_crear_canal", { p_nombre: "ventas", p_privado: true, p_descripcion: null, p_miembros: [ANA] }, C],
    [{ accion: "editar_canal", conversacion_id: C, cambios: { tema: null, es_general: true, creado_por: YO } }, "chat_editar_canal", { p_conv: C, p_cambios: { tema: null } }, null],
    [{ accion: "miembros", conversacion_id: C, agregar: [ANA] }, "chat_miembros_de_canal", { p_conv: C, p_agregar: [ANA], p_quitar: [] }, null],
    [{ accion: "unirse", conversacion_id: C }, "chat_unirse", { p_conv: C }, null],
    [{ accion: "salir", conversacion_id: C }, "chat_salir", { p_conv: C }, null],
  ])("%o", async (cuerpo, fn, args, data) => {
    g.respuesta = { data, error: null };
    const r = await conversacion(pide(cuerpo));
    expect([r.status, await r.json()]).toEqual([200, { id: C }]);
    expect(g.rpc.filter((x) => x.fn !== "chat_es_miembro")).toEqual([{ quien: "sesion", fn, args }]);
    expect(g.consultas.every((c) => c.op === "select")).toBe(true);
    expect(senales()[0].every((m) => JSON.stringify(m.payload) === JSON.stringify({ t: "conversacion", c: C }) && m.private)).toBe(true);
  });
  it("a quien quitan y a quien sale también les llega", async () => {
    g.tablas.chat_miembros = [{ user_id: ANA }];
    await conversacion(pide({ accion: "miembros", conversacion_id: C, quitar: [LUIS] }));
    expect(a()).toEqual([ANA, LUIS]);
    red.mockClear();
    await conversacion(pide({ accion: "salir", conversacion_id: C }));
    expect(a()).toEqual([YO, ANA]);
  });
  it("salir de donde no se está: ni toca la base ni señala a sus miembros", async () => {
    g.miembro = { data: false, error: null };
    const r = await conversacion(pide({ accion: "salir", conversacion_id: C }));
    expect([r.status, await r.json()]).toEqual([200, { id: C }]);
    expect(g.rpc.map((x) => x.fn)).toEqual(["chat_es_miembro"]);
    expect(g.consultas).toEqual([]);
    expect(red).not.toHaveBeenCalled();
  });
  it("en el ensayo, solo a quien está en él; y nunca a una cuenta de baja", async () => {
    g.tablas.chat_ajustes = { activo: false, piloto: [YO, LUIS] };
    g.tablas.profiles = [{ id: YO }, { id: ANA }];
    await conversacion(pide({ accion: "unirse", conversacion_id: C }));
    expect(a()).toEqual([YO]);
  });
  it("si no se sabe a quién, responde bien y no señala", async () => {
    g.falla.chat_ajustes = true;
    expect((await conversacion(pide({ accion: "unirse", conversacion_id: C }))).status).toBe(200);
    expect(red).not.toHaveBeenCalled();
  });
});

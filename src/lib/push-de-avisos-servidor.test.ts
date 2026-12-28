import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const fcm = vi.hoisted(() => ({ sendPush: vi.fn(async (t: string[], _m?: { title: string; body: string }) => ({ sent: t.length, dead: [] as string[] })), fcmConfigured: vi.fn(() => true) }));
vi.mock("@/lib/fcm", () => fcm);
const web = vi.hoisted(() => ({ sendToSub: vi.fn(async (_s: { endpoint: string }, _p: { body: string; url?: string }): Promise<{ ok: boolean; gone: boolean; temporal?: boolean; dudoso?: boolean }> => ({ ok: true, gone: false })), webListo: vi.fn(() => true) }));
vi.mock("@/lib/web-push-envio", () => web);

import { barreAvisos, empujaAviso, enviaAPersona, rutaDelAviso } from "@/lib/push-de-avisos-servidor";
import { AVISO_GENERICO } from "@/lib/avisos-web/estado-de-dispositivos";
import { repartePush } from "@/lib/reparte-push";

/** Una base de mentira con lo justo: una fila de aviso, el reclamo de `pushed_at`, perfiles y registros de push. */
function base(opts: { lang?: string; tokens?: string[]; marcas?: Record<string, string>; subs?: number; sinColumna?: boolean; kind?: string; creador?: string; rolCreador?: string; fila?: { delivery_id?: string | null; link?: string }; sinEnlace?: boolean; falla?: Record<string, boolean>; sueltas?: string[] }) {
  const roto = { data: null, error: { code: "XX000", message: "sin conexión" } };
  const fila = { id: "n1", user_id: "u1", message: "Your order #12 was canceled", message_es: null, kind: opts.kind ?? "canceled", delivery_id: "d1", created_at: new Date().toISOString(), pushed_at: null as string | null, created_by: opts.creador ?? null, link: null as string | null, ...opts.fila };
  const q = (tabla: string) => {
    const f: Record<string, unknown> = { tabla, op: "select", filtros: [] as unknown[] };
    const api: Record<string, unknown> = {};
    const ret = (fn: () => unknown) => Promise.resolve(fn());
    Object.assign(api, {
      select: (columnas?: string) => { f.columnas = columnas ?? ""; return api; }, eq: (c: string, v: unknown) => { (f.filtros as unknown[]).push([c, v]); return api; }, in: () => api, gte: () => api, delete: () => api,
      is: () => api, order: () => api, limit: () => api,
      update: (v: { pushed_at: string }) => { f.op = "update"; f.v = v; return api; },
      maybeSingle: () => ret(() => {
        if (opts.falla?.[tabla]) return roto;
        if (opts.sinEnlace && tabla === "notifications" && /\blink\b/.test(String(f.columnas))) return { data: null, error: { code: "42703", message: "column notifications.link does not exist" } };
        if (tabla === "notifications" && f.op === "update") {
          if (opts.sinColumna) return { data: null, error: { code: "PGRST204", message: "Could not find the 'pushed_at' column" } };
          if (fila.pushed_at || !["canceled", "pending", "ayuda_respuesta", "cliente_solicitud_nueva_gerente"].includes(fila.kind)) return { data: null, error: null };
          fila.pushed_at = (f.v as { pushed_at: string }).pushed_at;
          return { data: { ...fila }, error: null };
        }
        if (tabla === "notifications") return { data: fila, error: null };
        if (tabla === "profiles") return { data: { language: opts.lang ?? "en", id: opts.creador, role: opts.rolCreador ?? null, full_name: "" }, error: null };
        return { data: null, error: null };
      }),
      then: (res: (v: unknown) => unknown) => {
        if (opts.falla?.[tabla]) return res(roto);
        // Soltar el reclamo: solo la fila que se nombró.
        if (tabla === "notifications" && f.op === "update") {
          if ((f.v as { pushed_at: null }).pushed_at !== null || JSON.stringify(f.filtros) !== '[["id","n1"]]') throw new Error("esto no es soltar un reclamo");
          fila.pushed_at = null; opts.sueltas?.push("n1");
          return res({ data: null, error: null });
        }
        if (tabla === "notifications") return res({ data: fila.pushed_at ? [] : [{ id: fila.id }], error: null });
        return res(tabla === "device_tokens" ? { data: (opts.tokens ?? []).map((token) => ({ token, platform: opts.marcas?.[token] })), error: null }
          : tabla === "push_subscriptions" ? { data: Array.from({ length: opts.subs ?? 0 }, (_, i) => ({ id: "s" + i, endpoint: "e", p256dh: "p", auth: "a" })), error: null }
          : { data: [], error: null });
      },
    });
    return api;
  };
  return { from: q, schema: () => ({ from: q }) } as never;
}

const errores = vi.spyOn(console, "error").mockImplementation(() => undefined);
beforeEach(() => { fcm.sendPush.mockClear(); web.sendToSub.mockClear(); errores.mockClear(); });

describe("repartePush: a cada aparato una vez", () => {
  const msg = { title: "T", body: "B", url: "/home" };
  const sub = (id: string, endpoint: string) => ({ id, endpoint, p256dh: "p", auth: "a" });
  it("app de Android y iPhone: a los dos", async () => {
    expect(await repartePush({ tokens: ["t"], subs: [sub("1", "https://web.push.apple.com/a")], msg })).toEqual({ canal: "fcm+web", enviados: 2 });
  });
  it("la app y Chrome en el mismo Android: uno solo", async () => {
    expect(await repartePush({ tokens: ["t"], subs: [sub("1", "https://fcm.googleapis.com/x#android")], msg })).toEqual({ canal: "fcm", enviados: 1 });
    expect(web.sendToSub).not.toHaveBeenCalled();
  });
  it("la app ya no está (token muerto): se borra el token y avisa el navegador de ese teléfono", async () => {
    fcm.sendPush.mockResolvedValueOnce({ sent: 0, dead: ["t"] });
    const borraTokens = vi.fn(async () => undefined);
    expect(await repartePush({ tokens: ["t"], subs: [sub("1", "https://fcm.googleapis.com/x#android")], msg, borraTokens })).toEqual({ canal: "web", enviados: 1 });
    expect(borraTokens).toHaveBeenCalledWith(["t"]);
  });
  it("una suscripción muerta se borra y no para a las demás", async () => {
    web.sendToSub.mockResolvedValueOnce({ ok: false, gone: true });
    const borraSub = vi.fn(async () => undefined);
    expect((await repartePush({ tokens: [], subs: [sub("1", "x"), sub("2", "y")], msg, borraSub })).enviados).toBe(1);
    expect(borraSub.mock.calls).toEqual([["1"]]);
  });
  it("en la web el texto largo se recorta", async () => {
    await repartePush({ tokens: [], subs: [sub("1", "x")], msg: { ...msg, body: "a".repeat(900) } });
    expect(web.sendToSub.mock.calls[0][1].body).toHaveLength(180);
  });
  it("sin ningún aparato, nada", async () => {
    expect(await repartePush({ tokens: [], subs: [], msg })).toEqual({ canal: null, enviados: 0 });
  });
  it("cuenta los fallos que pasan: los de la web, y en la app los que ni llegaron ni están muertos", async () => {
    web.sendToSub.mockResolvedValueOnce({ ok: false, gone: false, temporal: true }).mockResolvedValueOnce({ ok: false, gone: false, temporal: false });
    expect(await repartePush({ tokens: [], subs: [sub("1", "x"), sub("2", "y")], msg })).toEqual({ canal: "web", enviados: 0, temporales: 1 });
    fcm.sendPush.mockResolvedValueOnce({ sent: 1, dead: ["b"] });
    expect(await repartePush({ tokens: ["a", "b", "c"], subs: [], msg })).toEqual({ canal: "fcm", enviados: 1, temporales: 1 });
  });
  it("la app de Android: un fallo rápido se reintenta, uno lento no, y con 5 s o más pudo ser un tiempo agotado y es dudoso", async () => {
    vi.useFakeTimers();
    try {
      for (const [ms, sale] of [[999, { temporales: 1 }], [1000, {}], [4999, {}], [5000, { dudosos: 1 }]] as const) {
        fcm.sendPush.mockImplementationOnce(async () => { await new Promise((ok) => setTimeout(ok, ms)); return { sent: 0, dead: [] }; });
        const p = repartePush({ tokens: ["a"], subs: [], msg });
        await vi.advanceTimersByTimeAsync(ms);
        expect(await p).toEqual({ canal: "fcm", enviados: 0, ...sale });
      }
    } finally { vi.useRealTimers(); }
  });
  it("que falle la app o un borrado no lanza ni esconde que a otro aparato sí le llegó", async () => {
    fcm.sendPush.mockRejectedValueOnce(new Error("red"));
    web.sendToSub.mockResolvedValueOnce({ ok: false, gone: true });
    const r = await repartePush({ tokens: ["t"], subs: [sub("1", "x"), sub("2", "y")], msg, borraSub: async () => { throw new Error("base"); } });
    expect(r).toEqual({ canal: "web", enviados: 1, temporales: 1 });
  });
});

describe("empujaAviso: una vez, en su idioma, en cada aparato", () => {
  it("el segundo intento (navegador + servidor) no manda otra vez", async () => {
    const b = base({ tokens: ["t1"] });
    expect((await empujaAviso(b, "n1")).enviados).toBe(1);
    expect((await empujaAviso(b, "n1")).enviados).toBe(0);
    expect(fcm.sendPush).toHaveBeenCalledTimes(1);
  });
  it("en español si el perfil dice es", async () => {
    await empujaAviso(base({ tokens: ["t1"], lang: "es" }), "n1");
    expect(fcm.sendPush.mock.calls[0][1]).toMatchObject({ title: "RTG Hub · Aviso", body: "Tu orden #12 fue anulada" });
  });
  it("con la app de Android y un navegador, llega a los dos, y la web lleva una ruta del hub", async () => {
    expect((await empujaAviso(base({ tokens: ["t1"], subs: 1 }), "n1")).enviados).toBe(2);
    expect(web.sendToSub.mock.calls[0][1].url).toMatch(/^\//);
  });
  it("la app de Android recibe el id del aviso, para saber qué abrir al tocarlo", async () => {
    await empujaAviso(base({ tokens: ["t1"] }), "n1");
    expect(fcm.sendPush.mock.calls[0][1]).toMatchObject({ data: { kind: "canceled", delivery_id: "d1", aviso: "n1" } });
  });
  it("sin la app de Android, por Web Push", async () => {
    const r = await empujaAviso(base({ tokens: [], subs: 1 }), "n1");
    expect(r.canal).toBe("web");
    expect(fcm.sendPush).not.toHaveBeenCalled();
    expect(web.sendToSub).toHaveBeenCalledTimes(1);
  });
  it("un kind que no suena no se manda", async () => {
    expect((await empujaAviso(base({ tokens: ["t1"], kind: "assigned" }), "n1")).enviados).toBe(0);
  });
  it("sin la migración 381 manda como antes (sin reclamo)", async () => {
    expect((await empujaAviso(base({ tokens: ["t1"], sinColumna: true }), "n1")).enviados).toBe(1);
  });
  it("insertado por un navegador: un vendedor sin relación no hace sonar el teléfono de otro", async () => {
    expect((await empujaAviso(base({ tokens: ["t1"], creador: "s9", rolCreador: "sales" }), "n1")).enviados).toBe(0);
    expect(fcm.sendPush).not.toHaveBeenCalled();
  });
  it("insertado por un navegador de gerencia: sale, con el texto del servidor (no el del cliente)", async () => {
    await empujaAviso(base({ tokens: ["t1"], creador: "m1", rolCreador: "manager", lang: "es" }), "n1");
    expect(fcm.sendPush.mock.calls[0][1]).toMatchObject({ body: "La orden fue anulada" });
  });
});

describe("un fallo que pasa no pierde el aviso", () => {
  const PASA = { ok: false, gone: false, temporal: true }, NO_PASA = { ok: false, gone: false, temporal: false };
  it("no llegó a ningún aparato: suelta el reclamo, y el barrido lo manda una sola vez", async () => {
    const sueltas: string[] = [], b = base({ subs: 1, sueltas });
    web.sendToSub.mockResolvedValueOnce(PASA);
    expect((await empujaAviso(b, "n1")).enviados).toBe(0);
    expect(sueltas).toEqual(["n1"]);
    expect(await barreAvisos(b)).toEqual({ revisados: 1, enviados: 1, quedan: 0 });
    expect(await barreAvisos(b)).toEqual({ revisados: 0, enviados: 0, quedan: 0 });
    expect(web.sendToSub).toHaveBeenCalledTimes(2);
    expect(sueltas).toHaveLength(1);
  });
  it("la app de Android tampoco: igual", async () => {
    const sueltas: string[] = [];
    fcm.sendPush.mockResolvedValueOnce({ sent: 0, dead: [] });
    await empujaAviso(base({ tokens: ["t1"], sueltas }), "n1");
    expect(sueltas).toEqual(["n1"]);
    expect(errores.mock.calls).toEqual([["[push] canceled no salió (1 fallos que pasan): se reintenta"]]);
  });
  it("llegó a uno y a otro no: NO se suelta (saldría dos veces)", async () => {
    const sueltas: string[] = [], b = base({ subs: 2, sueltas });
    web.sendToSub.mockResolvedValueOnce(PASA);
    expect((await empujaAviso(b, "n1")).enviados).toBe(1);
    expect(sueltas).toEqual([]);
    expect((await empujaAviso(b, "n1")).enviados).toBe(0);
    expect(web.sendToSub).toHaveBeenCalledTimes(2);
  });
  const DUDOSO = { ok: false, gone: false, temporal: false, dudoso: true };
  it("un aparato agotó el tiempo (pudo llegar) y otro falló rápido: NO se suelta, un solo intento a cada uno", async () => {
    const sueltas: string[] = [], b = base({ subs: 2, sueltas });
    web.sendToSub.mockResolvedValueOnce(DUDOSO).mockResolvedValueOnce(PASA);
    expect((await empujaAviso(b, "n1")).enviados).toBe(0);
    expect(await barreAvisos(b)).toEqual({ revisados: 0, enviados: 0, quedan: 0 });
    expect(sueltas).toEqual([]);
    expect(web.sendToSub).toHaveBeenCalledTimes(2);
  });
  it("la app de Android tardó 5 s y el navegador falló rápido: igual", async () => {
    vi.useFakeTimers();
    try {
      const sueltas: string[] = [], b = base({ tokens: ["t1"], subs: 1, sueltas });
      fcm.sendPush.mockImplementationOnce(async () => { await new Promise((ok) => setTimeout(ok, 5000)); return { sent: 0, dead: [] }; });
      web.sendToSub.mockResolvedValueOnce(PASA);
      const p = empujaAviso(b, "n1");
      await vi.advanceTimersByTimeAsync(5000);
      expect((await p).enviados).toBe(0);
      expect((await barreAvisos(b)).revisados).toBe(0);
      expect(sueltas).toEqual([]);
      expect([fcm.sendPush.mock.calls.length, web.sendToSub.mock.calls.length]).toEqual([1, 1]);
    } finally { vi.useRealTimers(); }
  });
  it("no se pudo leer una lista y en la otra hubo un dudoso: no lanza ni se suelta, y queda escrito", async () => {
    const sueltas: string[] = [], b = base({ subs: 1, falla: { device_tokens: true }, sueltas });
    web.sendToSub.mockResolvedValueOnce(DUDOSO);
    expect(await enviaAPersona(b, "u1", { title: "t", body: "b" })).toEqual({ canal: "web", enviados: 0, dudosos: 1 });
    expect(errores.mock.calls).toEqual([["[push] no se pudieron leer los teléfonos: XX000"]]);
    web.sendToSub.mockResolvedValueOnce(DUDOSO);
    await empujaAviso(b, "n1");
    expect(sueltas).toEqual([]);
  });
  it("un fallo que no se arregla solo, sin aparatos, o callado por una regla: no se suelta", async () => {
    const sueltas: string[] = [];
    web.sendToSub.mockResolvedValueOnce(NO_PASA);
    await empujaAviso(base({ subs: 1, sueltas }), "n1");
    web.sendToSub.mockResolvedValueOnce({ ok: false, gone: true });
    await empujaAviso(base({ subs: 1, sueltas }), "n1");
    await empujaAviso(base({ sueltas }), "n1");
    await empujaAviso(base({ subs: 1, sueltas, creador: "s9", rolCreador: "sales" }), "n1");
    const apagado = [{ fila: 13, categoria: "Deliveries", encendido: false, controlable: true, celdas: [{ columna: "sales", kinds: ["canceled"], campana: true, push: true }] },
      { fila: 1, categoria: "x", encendido: true, controlable: true, celdas: [{ columna: "sales", kinds: ["canceled"], campana: true, push: true }] }] as never;
    expect((await empujaAviso(base({ subs: 1, sueltas }), "n1", Date.now(), apagado)).omitido).toBe("apagado en Notification Center");
    expect(sueltas).toEqual([]);
  });
  it.each([["push_subscriptions", "fcm", "navegadores"], ["device_tokens", "web", "teléfonos"]])("no se pudo leer %s: avisa por la otra, y lo deja escrito", async (tabla, canal, cuales) => {
    const sueltas: string[] = [], b = () => base({ tokens: ["t1"], subs: 1, falla: { [tabla]: true }, sueltas });
    expect(await enviaAPersona(b(), "u1", { title: "t", body: "b" })).toEqual({ canal, enviados: 1 });
    expect(errores.mock.calls).toEqual([[`[push] no se pudieron leer los ${cuales}: XX000`]]);
    expect((await empujaAviso(b(), "n1")).enviados).toBe(1);
    expect(sueltas).toEqual([]);
  });
  describe("en cada envío se mira de qué dispositivo es cada registro", () => {
    const msg = { title: "Persona Uno", body: "Lo privado", neutro: { title: "iFloor Chat", body: "Mensaje nuevo" }, data: { kind: "chat" } };
    const orden = { title: "RTG Hub", body: "Orden 12" };
    const ID = { bueno: "aaaa-1111", pendiente: "bbbb-2222", revocado: "cccc-3333", borrado: "dddd-4444" };
    const ESTADOS: Record<string, string> = { [ID.bueno]: "approved", [ID.pendiente]: "pending", [ID.revocado]: "revoked" };
    let lee: string[], cae: number;
    beforeEach(() => {
      lee = []; cae = 0;
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://base.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-falsa");
      vi.stubGlobal("fetch", vi.fn(async (u: string) => {
        if (!u.includes("/security_devices?")) return new Response(null, { status: 500 });
        lee.push(u.replace("http://base.test/rest/v1/", ""));
        if (cae-- > 0) throw new TypeError("fetch failed");
        return Response.json(/in\.\((.*)\)/.exec(u)![1].split(",").filter((id) => ESTADOS[id]).map((id) => ({ id, status: ESTADOS[id] })));
      }));
      return () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); };
    });
    const APARATOS: [string, (marca: string) => { tokens: string[]; marcas?: Record<string, string>; subs: { id: string; endpoint: string; p256dh: string; auth: string }[] }][] = [
      ["la app de Android", (m) => ({ tokens: ["t"], marcas: { t: "android" + m }, subs: [] })],
      ["el navegador de una computadora", (m) => ({ tokens: [], subs: [{ id: "s", endpoint: "https://fcm.googleapis.com/x#web" + m, p256dh: "p", auth: "a" }] })],
      ["el navegador de un Android", (m) => ({ tokens: [], subs: [{ id: "s", endpoint: "https://fcm.googleapis.com/x#android" + m, p256dh: "p", auth: "a" }] })],
      ["un iPhone", (m) => ({ tokens: [], subs: [{ id: "s", endpoint: "https://web.push.apple.com/x#web" + m, p256dh: "p", auth: "a" }] })],
    ];
    const recibio = () => [...fcm.sendPush.mock.calls.map((c) => c[1]!.body), ...web.sendToSub.mock.calls.map((c) => c[1].body)];
    describe.each(APARATOS)("%s", (_a, aparato) => {
      it.each([
        ["aprobado", "." + ID.bueno, ["Lo privado"], ["Orden 12"]],
        ["pendiente", "." + ID.pendiente, ["Lo privado"], ["Orden 12"]],
        ["revocado, aunque su fila siga ahí", "." + ID.revocado, [], []],
        ["borrado de Security", "." + ID.borrado, ["Mensaje nuevo"], ["Orden 12"]],
        ["sin id, de los de antes", "", ["Mensaje nuevo"], ["Orden 12"]],
      ])("%s", async (_n, marca, delChat, deUnaOrden) => {
        await repartePush({ ...aparato(marca), msg });
        expect(recibio()).toEqual(delChat);
        fcm.sendPush.mockClear(); web.sendToSub.mockClear();
        await repartePush({ ...aparato(marca), msg: orden });
        expect(recibio()).toEqual(deUnaOrden);
        // Una lectura por envío, y ninguna sin ids.
        expect(lee).toEqual(marca ? Array(2).fill("security_devices?select=id,status&id=in.(" + marca.slice(1) + ")") : []);
      });
      it("si no se puede leer el estado, se reintenta una vez; si sigue sin poderse, el genérico para cualquier aviso", async () => {
        cae = 1;
        await repartePush({ ...aparato("." + ID.bueno), msg });
        expect([recibio(), lee.length]).toEqual([["Lo privado"], 2]);
        cae = 9; lee = []; fcm.sendPush.mockClear(); web.sendToSub.mockClear();
        await repartePush({ ...aparato("." + ID.bueno), msg });
        await repartePush({ ...aparato("." + ID.bueno), msg: orden });
        expect([recibio(), lee.length]).toEqual([[AVISO_GENERICO.body, AVISO_GENERICO.body], 4]);
        // El que no lleva id no depende de esa lectura.
        fcm.sendPush.mockClear(); web.sendToSub.mockClear();
        await repartePush({ ...aparato(""), msg: orden });
        expect(recibio()).toEqual(["Orden 12"]);
      });
      it("lo revocan justo mientras se apunta: la fila se queda, y no recibe nada", async () => {
        const fila = aparato(".eeee-5555");
        ESTADOS["eeee-5555"] = "approved";
        await repartePush({ ...fila, msg: orden });
        ESTADOS["eeee-5555"] = "revoked";
        expect(await repartePush({ ...fila, msg: orden })).toEqual({ canal: null, enviados: 0 });
        expect(recibio()).toEqual(["Orden 12"]);
      });
    });
    it("una persona con varios: a cada uno lo suyo, con una sola lectura, y los muertos de los dos grupos se borran", async () => {
      fcm.sendPush.mockResolvedValueOnce({ sent: 0, dead: ["bueno"] }).mockResolvedValueOnce({ sent: 0, dead: [] });
      const borraTokens = vi.fn(async () => null);
      expect(await repartePush({ tokens: ["bueno", "viejo", "perdido"], marcas: { viejo: "android", bueno: "android." + ID.bueno, perdido: "android." + ID.revocado }, subs: [], msg, borraTokens }))
        .toEqual({ canal: "fcm", enviados: 0, temporales: 1 });
      expect(fcm.sendPush.mock.calls.map((c) => [c[0], c[1]!.body])).toEqual([[["bueno"], "Lo privado"], [["viejo"], "Mensaje nuevo"]]);
      expect(borraTokens).toHaveBeenCalledWith(["bueno"]);
      expect(lee).toHaveLength(1);
    });
    it("enviaAPersona lee la marca de cada token", async () => {
      await enviaAPersona(base({ tokens: ["a", "b", "c"], marcas: { a: "android." + ID.bueno, b: "android." + ID.revocado, c: "android" } }), "u1", msg);
      expect(fcm.sendPush.mock.calls.map((c) => [c[0], c[1]!.body])).toEqual([[["a"], "Lo privado"], [["c"], "Mensaje nuevo"]]);
    });
  });
  it("lanza solo si además no llegó a ninguno: por la otra no había nada, o tampoco salió", async () => {
    const m = { title: "t", body: "b" };
    await expect(enviaAPersona(base({ falla: { push_subscriptions: true } }), "u1", m)).rejects.toMatchObject({ code: "XX000" });
    await expect(enviaAPersona(base({ tokens: ["t1"], subs: 1, falla: { push_subscriptions: true, device_tokens: true } }), "u1", m)).rejects.toMatchObject({ code: "XX000" });
    fcm.sendPush.mockResolvedValueOnce({ sent: 0, dead: ["t1"] });
    await expect(enviaAPersona(base({ tokens: ["t1"], falla: { push_subscriptions: true } }), "u1", m)).rejects.toMatchObject({ code: "XX000" });
    expect(await enviaAPersona(base({}), "u1", m)).toEqual({ canal: null, enviados: 0 });
  });
  it("…y empujaAviso no lanza: suelta el reclamo y sale en el siguiente barrido", async () => {
    const falla: Record<string, boolean> = { push_subscriptions: true }, sueltas: string[] = [], b = base({ subs: 1, falla, sueltas });
    expect(await empujaAviso(b, "n1")).toEqual({ enviados: 0, omitido: "error" });
    expect(sueltas).toEqual(["n1"]);
    expect(errores.mock.calls).toEqual([["[push] canceled no salió (base XX000): se reintenta"]]);
    falla.push_subscriptions = false;
    expect((await barreAvisos(b)).enviados).toBe(1);
  });
  it("no se pudo leer quién lo creó, su orden, o el puesto de quien lo recibe: tampoco se pierde", async () => {
    const sueltas: string[] = [], config = [{ fila: 1, categoria: "x", encendido: true, controlable: true, celdas: [] }] as never;
    expect((await empujaAviso(base({ subs: 1, sueltas, creador: "m1", rolCreador: "manager", falla: { deliveries: true } }), "n1")).omitido).toBe("error");
    expect((await empujaAviso(base({ subs: 1, sueltas, falla: { profiles: true } }), "n1", Date.now(), config)).omitido).toBe("error");
    expect(sueltas).toHaveLength(2);
    expect(web.sendToSub).not.toHaveBeenCalled();
  });
  it("si ni soltarlo se puede, lo deja escrito y no lanza", async () => {
    const falla: Record<string, boolean> = {}, b = base({ subs: 1, falla });
    web.sendToSub.mockImplementationOnce(async () => { falla.notifications = true; return PASA; });
    expect((await empujaAviso(b, "n1")).enviados).toBe(0);
    expect(errores).toHaveBeenCalledWith(expect.stringContaining("soltar"), "XX000");
  });
});

describe("al tocarlo abre lo mismo que la campana", () => {
  const url = async (o: Parameters<typeof base>[0]) => { await empujaAviso(base({ subs: 1, ...o }), "n1"); return web.sendToSub.mock.calls[0]?.[1].url; };
  it("la respuesta de ayuda, a la ayuda", async () => expect(await url({ kind: "ayuda_respuesta", fila: { delivery_id: null } })).toBe("/home/ayuda"));
  it("una solicitud de cliente, a su enlace", async () =>
    expect(await url({ kind: "cliente_solicitud_nueva_gerente", fila: { delivery_id: null, link: "/customers?solicitud=7" } })).toBe("/customers?solicitud=7"));
  it("una orden, a la orden", async () => expect(await url({})).toBe("/?order=d1"));
  it("sin la columna link sale igual, y una sola vez", async () => {
    const b = base({ subs: 1, sinEnlace: true });
    expect((await empujaAviso(b, "n1")).enviados).toBe(1);
    expect((await empujaAviso(b, "n1")).enviados).toBe(0);
    expect(web.sendToSub.mock.calls.map((c) => c[1].url)).toEqual(["/?order=d1"]);
    expect((await empujaAviso(base({ subs: 1, sinEnlace: true, sinColumna: true }), "n1")).enviados).toBe(1);
  });
  it("un enlace que no es una pantalla del hub, al inicio", () => {
    for (const link of ["https://evil.com", "//evil.com", "/\\evil.com", "javascript:alert(1)", "/api/auth/salir", "/API/x", "/%61pi/x", "/auth/callback?next=/", "/auth", "/home/../api/x",
      "/timetracker/api/x", "/timetracker/clock-in/api/cron", "/x/AUTH/y", "/x%2Fapi%2Fy", "/%", "/home?x=\\evil"]) {
      expect(rutaDelAviso({ kind: "canceled", delivery_id: null, link }), link).toBe("/");
    }
    expect(rutaDelAviso({ kind: "canceled", delivery_id: null })).toBe("/");
    for (const link of ["/authx", "/apiary", "/home/chat?c=1&m=2", "/home?de=/api/x"]) expect(rutaDelAviso({ kind: "x", delivery_id: null, link })).toBe(link);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const envia = vi.hoisted(() => ({ app: vi.fn(async (t: string[], _m: { data?: Record<string, string> }) => ({ sent: t.length, dead: [] as string[] })), web: vi.fn(async (_s: { endpoint: string }) => ({ ok: true, gone: false })) }));
vi.mock("@/lib/fcm", () => ({ fcmConfigured: () => true, sendPush: envia.app }));
vi.mock("@/lib/web-push-envio", () => ({ webListo: () => true, sendToSub: envia.web }));
vi.mock("@/lib/avisos-web/olvida", () => ({ cuentaApagada: async () => false }));

import { empujaASusAparatos } from "@/lib/clockin/notify";
import { enviaAPersona } from "@/lib/push-de-avisos-servidor";
import { suenaEnTodos } from "./en-todos";

const U = "11111111-2222-4333-8444-000000000001";
const sub = (id: string, endpoint: string) => ({ id, endpoint, p256dh: "p", auth: "a" });
const SUBS = [sub("tel", "https://fcm.googleapis.com/x#android.abc"), sub("pc", "https://fcm.googleapis.com/y#web")];
const admin = { from: () => ({ select: () => ({ eq: async () => ({ data: [{ token: "t" }], error: null }) }) }), schema: () => ({ from: () => ({ select: () => ({ eq: async () => ({ data: SUBS, error: null }) }) }) }) } as never;

/** La base: `activo` no se le enseña a nadie; solo contesta por la lista. */
let piloto: string[], falla: boolean, pedidos: string[];
beforeEach(() => {
  piloto = [U]; falla = false; pedidos = [];
  envia.app.mockClear(); envia.web.mockClear();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://base.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-falsa");
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    if (u.includes("/device_tokens")) return Response.json([{ token: "t" }]);
    pedidos.push(decodeURIComponent(u));
    return falla ? new Response("", { status: 500 }) : Response.json(piloto.some((p) => u.includes(p)) ? [{ id: 1 }] : []);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const aCuales = () => envia.web.mock.calls.map(([s]) => (s as unknown as { id: string }).id).sort();

describe("sonar en todos los aparatos", () => {
  it.each([
    ["la campana y el chat", () => enviaAPersona(admin, U, { title: "t", body: "b" })],
    ["Time Tracker", () => empujaASusAparatos(U, SUBS, { title: "t", body: "b", url: "/timetracker/live" })],
  ])("%s: en la lista de prueba, la app y los dos navegadores; fuera de ella, sin repetir en el teléfono", async (_n, manda) => {
    await manda();
    expect([envia.app.mock.calls.length, aCuales()]).toEqual([1, ["pc", "tel"]]);
    envia.web.mockClear(); piloto = [];
    await manda();
    expect(aCuales()).toEqual(["pc"]);
  });
  it("mira solo la lista, no si el chat ya se abrió a todos", async () => {
    await suenaEnTodos(U, ["t"], SUBS);
    expect(pedidos).toEqual([`http://base.test/rest/v1/chat_ajustes?select=id&id=eq.1&piloto=cs.{${U}}`]);
  });
  it("si la base no contesta, la regla de siempre; y sin app o sin navegador de Android ni pregunta", async () => {
    falla = true;
    expect(await suenaEnTodos(U, ["t"], SUBS)).toBe(false);
    pedidos = [];
    expect([await suenaEnTodos(U, [], SUBS), await suenaEnTodos(U, ["t"], [SUBS[1]]), pedidos]).toEqual([false, false, []]);
  });
  it("el aviso de Time Tracker le dice a la app qué pantalla abrir", async () => {
    await empujaASusAparatos(U, [], { title: "t", body: "b", url: "/timetracker/live", tag: "mgr_late" });
    expect(envia.app.mock.calls[0][1].data).toEqual({ kind: "mgr_late", pantalla: "tt-en-vivo" });
  });
});

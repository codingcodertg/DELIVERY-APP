import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const YO = "00000000-0000-4000-8000-0000000000a0", C = "00000000-0000-4000-8000-0000000000c1", M = "00000000-0000-4000-8000-0000000000d1";
const g = vi.hoisted(() => ({ acceso: { puedo: true, soy_admin: true }, tablas: {} as Record<string, unknown>, filtros: [] as string[] }));
vi.mock("@/lib/chat/servidor/puerta", async () => {
  const no = (codigo: string, estado: number) => Response.json({ codigo }, { status: estado });
  return { responde: no, respuestaDeError: () => no("sin-conexion", 500), puertaDelChat: async () => ({ ok: true, datos: {}, auth: { user: { id: YO }, supabase: {
    rpc: async () => ({ data: [g.acceso], error: null }),
    from: (t: string) => {
      const q: Record<string, unknown> = { maybeSingle: async () => ({ data: g.tablas[t] ?? null, error: null }), then: (ok: (r: unknown) => unknown) => ok({ data: g.tablas[t] ?? [], error: null }) };
      for (const f of ["select", "in", "is", "order", "limit"]) q[f] = () => q;
      q.eq = (c: string, v: string) => { g.filtros.push(t + "." + c + "=" + v); return q; };
      return q;
    } } } }) };
});
const manda = vi.hoisted(() => vi.fn(async (_a: unknown, _uid: string, _m: object) => ({ enviados: 3 })));
vi.mock("@/lib/chat/servidor/avisos", () => ({ ESPERA_ANTES_DE_AVISAR_MS: 0, mandaElAviso: manda }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { POST } from "./route";
const pide = () => POST(new Request("http://x/api/chat/probar-aviso", { method: "POST" }));

beforeEach(() => {
  g.acceso = { puedo: true, soy_admin: true }; g.filtros = []; manda.mockClear();
  g.tablas = { chat_miembros: [{ conversacion_id: C }], chat_mensajes: { id: M, conversacion_id: C, autor_nombre: "Persona Uno", cuerpo: "Hola" }, chat_conversaciones: { tipo: "directo", nombre: null, privado: true }, profiles: { language: "es" } };
});

it("solo a quien toca el botón, con el texto y el destino de verdad", async () => {
  expect(await (await pide()).json()).toEqual({ enviados: 3 });
  expect(manda.mock.calls.map((c) => c.slice(1))).toEqual([[YO, { title: "Persona Uno", body: "Hola", neutro: { title: "iFloor Chat", body: "Mensaje nuevo en iFloor Chat" }, url: `/home/chat?c=${C}&m=${M}`, tag: "chat:" + C, data: { kind: "chat", c: C, m: M } }]]);
  expect(g.filtros).toContain("chat_miembros.user_id=" + YO);
});
it("quien no es administrador, o no tiene el chat, no", async () => {
  for (const a of [{ puedo: true, soy_admin: false }, { puedo: false, soy_admin: true }]) { g.acceso = a; expect((await pide()).status).toBe(403); }
  expect(manda).not.toHaveBeenCalled();
});
it("sin conversaciones o sin mensajes no hay qué mandar", async () => {
  g.tablas.chat_mensajes = null; expect((await pide()).status).toBe(400);
  g.tablas.chat_miembros = []; expect((await pide()).status).toBe(400);
  expect(manda).not.toHaveBeenCalled();
});

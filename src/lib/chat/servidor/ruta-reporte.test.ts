import { beforeEach, describe, expect, it, vi } from "vitest";

// La ruta de los reportes con la base, la señal y el tope simulados. Nada sale de aquí.
type R = { data: unknown; error: { code: string; message: string } | null };
const g = vi.hoisted(() => ({ rpc: [] as { fn: string; args: unknown }[], contesta: {} as Record<string, R>, senales: [] as unknown[], entrarComo: false }));
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => ({
  ok: true, user: { id: "00000000-0000-4000-8000-0000000000a0" },
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "x" } } }) }, rpc: async (fn: string, args: unknown) => { g.rpc.push({ fn, args }); return g.contesta[fn] ?? { data: null, error: null }; } },
}) }));
vi.mock("@/lib/impersonation", () => ({ sesionDeEntrarComo: () => g.entrarComo }));
vi.mock("@/lib/rate-limit", () => ({ limita: async () => ({ ok: true }), respuesta429: () => new Response(null) }));
vi.mock("./senal", () => ({ emiteSenal: async (a: string[], s: unknown) => { if (a.length) g.senales.push([a, s]); } }));
import { POST } from "@/app/api/chat/reporte/route";

const ID = "00000000-0000-4000-8000-000000000001", T = "00000000-0000-4000-8000-000000000002", C = "00000000-0000-4000-8000-000000000003", U = "00000000-0000-4000-8000-0000000000a1";
const datos = { tipo: "other", texto: "privado", pendiente: true, orden_id: null, orden_texto: null, personas: [{ escrito: "Ana", id: ID }] };
const pide = (x: unknown) => POST(new Request("http://x/api/chat/reporte", { method: "POST", body: JSON.stringify(x) }));
beforeEach(() => { Object.assign(g, { rpc: [], contesta: {}, senales: [], entrarComo: false }); });

describe("la ruta de los reportes", () => {
  it("proponer: un mensaje nuevo de iFloor para los miembros, solo con ids; ni la respuesta ni la señal dicen nada del reporte", async () => {
    g.contesta.chat_reporte_proponer = { data: [{ reporte_id: ID, tarjeta: T, tarjeta_seq: "9", conversacion: C, senal: [U] }], error: null };
    const r = await pide({ accion: "proponer", mensaje: ID, datos });
    expect([r.status, await r.json()]).toEqual([200, { ok: true }]);
    expect(g.rpc).toEqual([{ fn: "chat_reporte_proponer", args: { p_mensaje: ID, p_datos: datos } }]);
    expect(g.senales).toEqual([[[U], { t: "mensaje", c: C, m: T, s: 9, a: null }]]);
  });
  it.each([
    [{ accion: "editar", id: ID, version: 2, datos }, "chat_reporte_editar", { p_id: ID, p_datos: datos, p_version: 2 }],
    [{ accion: "guardar", id: ID, version: 2 }, "chat_reporte_guardar", { p_id: ID, p_version: 2 }],
    [{ accion: "cancelar", id: ID }, "chat_reporte_cancelar", { p_id: ID }],
    [{ accion: "ligar", id: ID, orden: T }, "chat_reporte_ligar", { p_id: ID, p_orden: T }],
  ])("%j: cambia la tarjeta, y los demás la releen", async (x, fn, args) => {
    g.contesta[fn] = { data: [U], error: null };
    g.contesta.chat_reportes_ver = { data: [{ tarjeta_id: T, conversacion_id: C }], error: null };
    expect((await pide(x)).status).toBe(200);
    expect(g.rpc[0]).toEqual({ fn, args });
    expect(g.senales).toEqual([[[U], { t: "cambio", c: C, m: T }]]);
  });
  it("anular", async () => {
    g.contesta.chat_reporte_anular = { data: [{ tarjeta: T, conversacion: C, senal: [U] }], error: null };
    expect((await pide({ accion: "anular", historial: ID, motivo: "era otra persona" })).status).toBe(200);
    expect(g.senales).toEqual([[[U], { t: "cambio", c: C, m: T }]]);
  });
  it("repetirlo (la base no devuelve a nadie) no señala nada", async () => {
    g.contesta.chat_reporte_guardar = { data: [], error: null };
    expect((await pide({ accion: "guardar", id: ID, version: 1 })).status).toBe(200);
    expect([g.rpc.length, g.senales]).toEqual([1, []]);
  });
  it.each([["42501", 403, "sin-permiso"], ["22023", 400, "no-valido"], ["54000", 429, "muy-seguido"], ["PGRST202", 404, "no-disponible"]])("la base dice %s", async (code, estado, codigo) => {
    g.contesta.chat_reporte_guardar = { data: null, error: { code, message: "privado" } };
    const r = await pide({ accion: "guardar", id: ID, version: 1 }), x = await r.json();
    expect([r.status, x.codigo, JSON.stringify(x).includes("privado"), g.senales]).toEqual([estado, codigo, false, []]);
  });
  it("lo mal formado y «Cambiar usuario» no llegan a la base", async () => {
    expect((await pide({ accion: "guardar", id: "x" })).status).toBe(400);
    g.entrarComo = true;
    expect((await pide({ accion: "guardar", id: ID, version: 1 })).status).toBe(403);
    expect(g.rpc).toEqual([]);
  });
});

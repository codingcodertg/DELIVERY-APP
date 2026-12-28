import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const g = vi.hoisted(() => ({ base: { data: null as unknown, error: null as { code: string } | null }, llamadas: [] as string[], senales: [] as unknown[][], despues: [] as (() => unknown)[], pasa: true, recogidas: null as Error | null }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", async (real) => ({ ...(await real<typeof import("next/server")>()), after: (f: () => unknown) => { g.despues.push(f); } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: async (f: string) => { g.llamadas.push(f); return g.base; } }) }));
vi.mock("./senal", () => ({ emiteSenal: async (...a: unknown[]) => { g.senales.push(a); return true; } }));
vi.mock("@/lib/cron-boleto-base", () => ({ cronAutorizadoORBoleto: async () => g.pasa }));
vi.mock("@/lib/reportes-choferes/eficiencia-servidor", () => ({ revisaRecogidas: async () => { if (g.recogidas) throw g.recogidas; return { hoy: "x", seco: false, listas: 0, choferes: 0, marcadas: 0, avisos: 0, sinEvento: 0, decisiones: [] }; } }));

import { GET } from "@/app/api/cron/recogidas-por-gps/route";
import { publicaLosAvisos } from "./bots";

const pide = (q = "") => GET(new Request("http://localhost/api/cron/recogidas-por-gps" + q));
beforeEach(() => { Object.assign(g, { base: { data: [], error: null }, llamadas: [], senales: [], despues: [], pasa: true, recogidas: null }); vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("los avisos de iFloor, en el servidor", () => {
  it("manda la señal a quien dice la base, sin autor y solo con ids", async () => {
    g.base.data = [{ mensaje_id: "m1", mensaje_seq: "7", conversacion_id: "c1", senal: ["u1", "u2"] }, { mensaje_id: "m2", mensaje_seq: 8, conversacion_id: "c2", senal: null }];
    expect(await publicaLosAvisos()).toBe(2);
    expect(g.senales).toEqual([[["u1", "u2"], { t: "mensaje", c: "c1", m: "m1", s: 7, a: null }], [[], { t: "mensaje", c: "c2", m: "m2", s: 8, a: null }]]);
  });
  it("no tiene por dónde avisar al teléfono ni escribir en la campana", () => {
    const codigo = readFileSync("src/lib/chat/servidor/bots.ts", "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    expect(codigo).not.toMatch(/avisos"|push|notif|programaAviso|insert|update/i);
  });
  it("sin la 455 se calla; con otro fallo lo apunta; nunca lanza", async () => {
    g.base = { data: null, error: { code: "PGRST202" } };
    expect(await publicaLosAvisos()).toBe(0);
    expect(console.error).not.toHaveBeenCalled();
    g.base = { data: null, error: { code: "57014" } };
    expect(await publicaLosAvisos()).toBe(0);
    expect(console.error).toHaveBeenCalledWith("[chat/bots]", "57014");
  });
  it("va después de contestar, aunque lo de las recogidas falle, y no en seco, ni al verificar, ni sin llave", async () => {
    expect((await pide()).status).toBe(200);
    expect([g.despues.length, g.llamadas]).toEqual([1, []]);
    await g.despues[0]();
    expect(g.llamadas).toEqual(["chat_bot_trabajo"]);
    g.recogidas = new Error("x");
    expect((await pide()).status).toBe(502);
    expect(g.despues).toHaveLength(2);
    await pide("?dry=1"); await pide("?verify=1");
    g.pasa = false;
    expect((await pide()).status).toBe(401);
    expect(g.despues).toHaveLength(2);
  });
});

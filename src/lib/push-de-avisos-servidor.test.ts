import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const fcm = vi.hoisted(() => ({ sendPush: vi.fn(async (t: string[], _m?: { title: string; body: string }) => ({ sent: t.length, dead: [] as string[] })), fcmConfigured: vi.fn(() => true) }));
vi.mock("@/lib/fcm", () => fcm);
const web = vi.hoisted(() => ({ sendToSub: vi.fn(async () => ({ ok: true, gone: false })) }));
vi.mock("@/lib/clockin/notify", () => web);

import { empujaAviso } from "@/lib/push-de-avisos-servidor";

/** Una base de mentira con lo justo: una fila de aviso, el reclamo de `pushed_at`, perfiles y registros de push. */
function base(opts: { lang?: string; tokens?: string[]; subs?: number; sinColumna?: boolean; kind?: string; creador?: string; rolCreador?: string }) {
  const fila = { id: "n1", user_id: "u1", message: "Your order #12 was canceled", message_es: null, kind: opts.kind ?? "canceled", delivery_id: "d1", created_at: new Date().toISOString(), pushed_at: null as string | null, created_by: opts.creador ?? null };
  const q = (tabla: string) => {
    const f: Record<string, unknown> = { tabla, op: "select", filtros: [] as unknown[] };
    const api: Record<string, unknown> = {};
    const ret = (fn: () => unknown) => Promise.resolve(fn());
    Object.assign(api, {
      select: () => api, eq: () => api, in: () => api, gte: () => api, delete: () => api,
      is: () => api,
      update: (v: { pushed_at: string }) => { f.op = "update"; f.v = v; return api; },
      maybeSingle: () => ret(() => {
        if (tabla === "notifications" && f.op === "update") {
          if (opts.sinColumna) return { data: null, error: { code: "PGRST204", message: "Could not find the 'pushed_at' column" } };
          if (fila.pushed_at || !["canceled", "pending"].includes(fila.kind)) return { data: null, error: null };
          fila.pushed_at = (f.v as { pushed_at: string }).pushed_at;
          return { data: fila, error: null };
        }
        if (tabla === "notifications") return { data: fila, error: null };
        if (tabla === "profiles") return { data: { language: opts.lang ?? "en", id: opts.creador, role: opts.rolCreador ?? null, full_name: "" }, error: null };
        return { data: null, error: null };
      }),
      then: (res: (v: unknown) => unknown) => res(
        tabla === "device_tokens" ? { data: (opts.tokens ?? []).map((token) => ({ token })), error: null }
          : tabla === "push_subscriptions" ? { data: Array.from({ length: opts.subs ?? 0 }, (_, i) => ({ id: "s" + i, endpoint: "e", p256dh: "p", auth: "a" })), error: null }
          : { data: [], error: null }),
    });
    return api;
  };
  return { from: q, schema: () => ({ from: q }) } as never;
}

beforeEach(() => { fcm.sendPush.mockClear(); web.sendToSub.mockClear(); process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "x"; process.env.VAPID_PRIVATE_KEY = "y"; });

describe("empujaAviso: una vez, en su idioma, por un canal", () => {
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
  it("sin teléfono del hub, por Web Push de Time Tracker", async () => {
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

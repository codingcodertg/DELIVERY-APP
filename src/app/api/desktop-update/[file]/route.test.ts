import { beforeEach, describe, expect, it, vi } from "vitest";

const falso = vi.hoisted(() => ({ get: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@vercel/blob", () => ({ get: falso.get }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc: falso.rpc }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }));
import { CABECERA_DISPOSITIVO } from "@/lib/security/reglas";
import { GET } from "./route";

const pide = (file: string, conId = true) => GET(new Request(`https://hub.test/api/desktop-update/${file}`, {
  headers: { "x-real-ip": "203.0.113.7", ...(conId ? { [CABECERA_DISPOSITIVO]: "3f2a9c1e-7b44-4d0a-9e21-0c5d8a6b1f00" } : {}) },
}), { params: Promise.resolve({ file }) });
const EXE = "RTG-Hub-Setup-1.7.7.exe";

/** El contador de la base, de mentira: suma por cubo. */
let hits: Record<string, number>;
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.test"; process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
  hits = {};
  falso.get.mockImplementation(async () => ({ statusCode: 200, stream: new Response("MZ").body }));
  falso.rpc.mockImplementation(async (_: string, a: { p_bucket: string; p_max: number }) => {
    hits[a.p_bucket] = (hits[a.p_bucket] ?? 0) + 1;
    return { data: { allowed: hits[a.p_bucket] <= a.p_max, reset: Date.now() / 1000 + 60 }, error: null };
  });
});

describe("/api/desktop-update: topes", () => {
  it("60 computadoras desde la misma IP miran la versión 6 veces y bajan 3 versiones en un día: ninguna se queda sin", async () => {
    for (let i = 0; i < 60 * 6; i++) expect((await pide("latest.yml")).status).toBe(200);
    for (let i = 0; i < 60 * 3; i++) expect((await pide(EXE)).status).toBe(200);
  });
  it("pasado el tope del instalador, 429 sin tocar el almacén; mirar la versión sigue", async () => {
    let r = await pide(EXE);
    for (let i = 0; i < 400 && r.status === 200; i++) r = await pide(EXE);
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    const antes = falso.get.mock.calls.length;
    expect((await pide(EXE)).status).toBe(429);
    expect(falso.get.mock.calls.length).toBe(antes);
    expect((await pide("latest.yml")).status).toBe(200);
  });
  it("con el global agotado, una computadora sigue bajando latest.yml y el .exe; solo queda el aviso", async () => {
    const cubos: string[] = [];
    falso.rpc.mockImplementation(async (_: string, a: { p_bucket: string }) => {
      cubos.push(a.p_bucket);
      return { data: { allowed: !a.p_bucket.includes("desktop-update-exe-dia"), reset: Date.now() / 1000 + 60 }, error: null };
    });
    expect((await pide("latest.yml")).status).toBe(200);
    expect(console.error).not.toHaveBeenCalled();
    expect((await pide(EXE)).status).toBe(200);
    expect(cubos.some((c) => c.includes("desktop-update-exe-dia"))).toBe(true);
    expect(console.error).toHaveBeenCalledTimes(1);
  });
  it("si el contador falla, se actualiza igual", async () => {
    falso.rpc.mockRejectedValue(new Error("sin base"));
    expect((await pide(EXE)).status).toBe(200);
    expect((await pide("latest.yml")).status).toBe(200);
  });
  it("sin identificarse no baja nada ni gasta del tope", async () => {
    expect((await pide(EXE, false)).status).toBe(401);
    expect(falso.rpc).not.toHaveBeenCalled();
  });
});

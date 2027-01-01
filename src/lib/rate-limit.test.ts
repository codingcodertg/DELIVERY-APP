import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock del cliente de servicio CRUDO (el limitador usa createClient directo, sin el wrapper de enseñanza): cada prueba
// decide qué devuelve la RPC.
const rpc = vi.fn();
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));

import { ipDe, limita, respuesta429 } from "./rate-limit";

const pet = (headers: Record<string, string>) => new Request("https://x/api/notify", { headers });

beforeEach(() => {
  rpc.mockReset();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "svc-test";
});

describe("ipDe", () => {
  it("prefiere x-vercel-forwarded-for (el cliente no lo puede falsear)", () => {
    expect(ipDe(pet({ "x-vercel-forwarded-for": "7.7.7.7", "x-forwarded-for": "1.2.3.4, 7.7.7.7" }))).toBe("7.7.7.7");
  });
  it("con solo x-forwarded-for toma el ÚLTIMO salto: el primero lo escribe el cliente", () => {
    expect(ipDe(pet({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }))).toBe("5.6.7.8");
  });
  it("cae a x-real-ip", () => {
    expect(ipDe(pet({ "x-real-ip": "9.9.9.9" }))).toBe("9.9.9.9");
  });
  it.each([
    ["2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"],
    ["2001:0DB8:0001:0002::1", "2001:db8:1:2::/64"],
    ["2001:db8:1:3::1", "2001:db8:1:3::/64"],
    ["2001:db8::9", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["[2001:db8:1:2::1]:443", "2001:db8:1:2::/64"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
    ["::ffff:7.7.7.7", "7.7.7.7"],
    ["0:0:0:0:0:ffff:7.7.7.7", "7.7.7.7"],
    ["7.7.7.7", "7.7.7.7"],
    ["1:2:3", "1:2:3"],
    ["1::2::3", "1::2::3"],
    ["zz::1", "zz::1"],
  ])("cuenta por conexión: %s", (ip, esperado) => {
    for (const cabecera of ["x-vercel-forwarded-for", "x-real-ip", "x-forwarded-for"]) expect(ipDe(pet({ [cabecera]: ip }))).toBe(esperado);
  });
  it("sin cabeceras, devuelve un marcador", () => {
    expect(ipDe(pet({}))).toBe("ip-desconocida");
  });
});

describe("limita", () => {
  it("deja pasar cuando la RPC dice allowed", async () => {
    rpc.mockResolvedValue({ data: { allowed: true, hits: 1, limit: 60, reset: 100 }, error: null });
    const r = await limita(pet({ "x-forwarded-for": "1.1.1.1" }), { clave: "notify", max: 60, ventanaSeg: 60 });
    expect(r.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith("check_rate_limit", { p_bucket: "notify:1.1.1.1", p_max: 60, p_window_seconds: 60 });
  });

  it("corta cuando la RPC dice NO allowed, con el reset", async () => {
    rpc.mockResolvedValue({ data: { allowed: false, hits: 61, limit: 60, reset: 12345 }, error: null });
    const r = await limita(pet({ "x-forwarded-for": "2.2.2.2" }), { clave: "notify", max: 60, ventanaSeg: 60 });
    expect(r).toEqual({ ok: false, reset: 12345 });
  });

  it("FALLA ABIERTO si la RPC devuelve error (p. ej. migración no aplicada)", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42883", message: "function does not exist" } });
    const r = await limita(pet({ "x-forwarded-for": "3.3.3.3" }), { clave: "notify", max: 60, ventanaSeg: 60 });
    expect(r.ok).toBe(true);
  });

  it("FALLA ABIERTO si la llamada lanza", async () => {
    rpc.mockRejectedValue(new Error("boom"));
    const r = await limita(pet({ "x-forwarded-for": "4.4.4.4" }), { clave: "notify", max: 60, ventanaSeg: 60 });
    expect(r.ok).toBe(true);
  });
});

describe("respuesta429", () => {
  it("es 429 con Retry-After", async () => {
    const reset = Math.floor(Date.now() / 1000) + 30;
    const res = respuesta429(reset);
    expect(res.status).toBe(429);
    const ra = Number(res.headers.get("Retry-After"));
    expect(ra).toBeGreaterThan(0);
    expect(ra).toBeLessThanOrEqual(30);
    const cuerpo = await res.json();
    expect(cuerpo.error).toBe("Too many requests");
  });
});

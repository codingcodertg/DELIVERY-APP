import { describe, expect, it, vi } from "vitest";
import { decideEntrada, esCredencialMala, esPasajero, estadoHttp, llaveDeDispositivo, quedanPocos, type Dependencias, type RespuestaDeAuth } from "./intentos-de-entrada";

// D-1269 · La decisión de /api/auth/sign-in, sin red.
const MALA: RespuestaDeAuth = { session: null, error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" } };
const BUENA: RespuestaDeAuth = { session: { access_token: "a", refresh_token: "r" }, error: null };
const deps = (p: Partial<Dependencias>): Dependencias => ({
  puerta: async () => ({ blocked: false, admin: false }),
  entrar: async () => BUENA,
  anota: async () => ({ blocked: false, remaining: 4 }),
  ...p,
});

describe("decideEntrada", () => {
  it("sin la 378 (la puerta falla) se entra como antes: fail-open", async () => {
    const anota = vi.fn(async () => { throw new Error("function does not exist"); });
    const r = await decideEntrada(deps({ puerta: async () => { throw new Error("404"); }, anota }));
    expect(r.kind).toBe("ok");
  });

  it("una contraseña mala sin la 378 sigue siendo «incorrecta», sin contador", async () => {
    const r = await decideEntrada(deps({ puerta: async () => null, entrar: async () => MALA, anota: async () => null }));
    expect(r).toEqual({ kind: "wrong", remaining: null });
  });

  it("el quinto fallo bloquea (lo dice la base al anotar)", async () => {
    const r = await decideEntrada(deps({ entrar: async () => MALA, anota: async () => ({ blocked: true, remaining: 0 }) }));
    expect(r.kind).toBe("blocked");
    expect(estadoHttp(r)).toBe(423);
  });

  it("un dispositivo bloqueado no llega ni a probar la contraseña", async () => {
    const entrar = vi.fn(async () => BUENA);
    const r = await decideEntrada(deps({ puerta: async () => ({ blocked: true, admin: false }), entrar }));
    expect(r.kind).toBe("blocked");
    expect(entrar).not.toHaveBeenCalled();
  });

  it("un admin entra aunque el dispositivo esté bloqueado", async () => {
    const r = await decideEntrada(deps({ puerta: async () => ({ blocked: true, admin: true }) }));
    expect(r.kind).toBe("ok");
  });

  it("un admin con demasiados fallos espera, no queda bloqueado", async () => {
    const entrar = vi.fn(async () => BUENA);
    const r = await decideEntrada(deps({ puerta: async () => ({ blocked: false, admin: true, retry_after: 600 }), entrar }));
    expect(r).toEqual({ kind: "cooldown", retryAfter: 600 });
    expect(estadoHttp(r)).toBe(429);
    expect(entrar).not.toHaveBeenCalled();
  });

  it("un 429 de Supabase no cuenta como intento", async () => {
    const anota = vi.fn(async () => ({ blocked: false, remaining: 4 }));
    const r = await decideEntrada(deps({ entrar: async () => ({ session: null, error: { status: 429, code: "over_request_rate_limit" } }), anota }));
    expect(r.kind).toBe("busy");
    expect(anota).not.toHaveBeenCalled();
  });

  it("un corte de red tampoco cuenta", async () => {
    const anota = vi.fn(async () => ({ blocked: false }));
    const r = await decideEntrada(deps({ entrar: async () => ({ session: null, error: { message: "fetch failed" } }), anota }));
    expect(r.kind).toBe("busy");
    expect(anota).not.toHaveBeenCalled();
  });

  it("entrar bien se anota como acierto (eso pone el contador a cero en la base)", async () => {
    const anota = vi.fn(async () => ({ blocked: false }));
    await decideEntrada(deps({ anota }));
    expect(anota).toHaveBeenCalledWith(true);
  });

  it("los fallos que quedan llegan a la pantalla", async () => {
    const r = await decideEntrada(deps({ entrar: async () => MALA, anota: async () => ({ blocked: false, remaining: 2 }) }));
    expect(r).toEqual({ kind: "wrong", remaining: 2 });
  });
});

describe("las piezas", () => {
  it("credencial mala: por código, y por texto en versiones viejas", () => {
    expect(esCredencialMala(MALA.error)).toBe(true);
    expect(esCredencialMala({ status: 400, code: "email_not_confirmed" })).toBe(false);
    expect(esCredencialMala({ status: 400, message: "Invalid login credentials" })).toBe(true);
    expect(esCredencialMala(null)).toBe(false);
  });
  it("pasajero: 429, 5xx y sin estado", () => {
    expect(esPasajero({ status: 429 })).toBe(true);
    expect(esPasajero({ status: 502 })).toBe(true);
    expect(esPasajero({ message: "x" })).toBe(true);
    expect(esPasajero({ status: 400, code: "invalid_credentials" })).toBe(false);
  });
  it("sin id de dispositivo, la llave es la IP", () => {
    expect(llaveDeDispositivo("abc-12345", "1.2.3.4")).toBe("abc-12345");
    expect(llaveDeDispositivo(null, "1.2.3.4")).toBe("ip:1.2.3.4");
  });
  it("el aviso de intentos solo con 1 o 2", () => {
    expect([4, 3, 2, 1, 0, null].map((n) => quedanPocos(n))).toEqual([false, false, true, true, false, false]);
  });
});

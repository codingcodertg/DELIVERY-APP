import { describe, expect, it, vi } from "vitest";
import { decideEntrada, esCredencialMala, esPasajero, estadoHttp, ipParaReenviar, llaveDeEntrada, quedanPocos, type Dependencias, type RespuestaDeAuth } from "./intentos-de-entrada";

// D-1271 · La decisión de /api/auth/sign-in, sin red.
const MALA: RespuestaDeAuth = { session: null, error: { status: 400, code: "invalid_credentials", message: "Invalid login credentials" } };
const BUENA: RespuestaDeAuth = { session: { access_token: "a", refresh_token: "r" }, error: null };
const deps = (p: Partial<Dependencias>): Dependencias => ({
  puerta: async () => ({ blocked: false, try_anyway: false }),
  entrar: async () => BUENA,
  anota: async () => ({ blocked: false, remaining: 4 }),
  ...p,
});

describe("decideEntrada", () => {
  it("sin la 384 (la puerta falla) se entra como antes: fail-open", async () => {
    const anota = vi.fn(async () => null);
    const r = await decideEntrada(deps({ puerta: async () => { throw new Error("404"); }, anota }));
    expect(r.kind).toBe("ok");
  });

  it("si anotar falla de verdad, falla CERRADO: sin sesión", async () => {
    const r = await decideEntrada(deps({ anota: async () => { throw new Error("db down"); } }));
    expect(r.kind).toBe("busy");
    const r2 = await decideEntrada(deps({ entrar: async () => MALA, anota: async () => { throw new Error("db down"); } }));
    expect(r2.kind).toBe("busy");
  });

  it("una contraseña mala sin la 384 sigue siendo «incorrecta», sin contador", async () => {
    const r = await decideEntrada(deps({ puerta: async () => null, entrar: async () => MALA, anota: async () => null }));
    expect(r).toEqual({ kind: "wrong", remaining: null });
  });

  it("el quinto fallo bloquea (lo dice la base al anotar)", async () => {
    const r = await decideEntrada(deps({ entrar: async () => MALA, anota: async () => ({ blocked: true, remaining: 0 }) }));
    expect(r.kind).toBe("blocked");
    expect(estadoHttp(r)).toBe(423);
  });

  it("un dispositivo bloqueado no entra ni con la contraseña buena, pero la llamada se hace igual (mismo tiempo)", async () => {
    const entrar = vi.fn(async () => BUENA);
    const anota = vi.fn(async () => ({ blocked: true }));
    const r = await decideEntrada(deps({ puerta: async () => ({ blocked: true, try_anyway: false }), entrar, anota }));
    expect(r.kind).toBe("blocked");
    expect(entrar).toHaveBeenCalled();
    expect(anota).not.toHaveBeenCalled();
  });

  it("cuenta/IP en espera desde un dispositivo de confianza: la contraseña buena entra", async () => {
    const r = await decideEntrada(deps({ puerta: async () => ({ blocked: true, try_anyway: true }) }));
    expect(r.kind).toBe("ok");
  });

  it("cuenta/IP en espera desde un dispositivo desconocido: bloqueado aunque la contraseña sea buena", async () => {
    const r = await decideEntrada(deps({ puerta: async () => ({ blocked: true, try_anyway: false }) }));
    expect(r).toEqual({ kind: "blocked" });
  });

  it("con bloqueo, un fallo pasajero de Supabase se ve como el bloqueo (423)", async () => {
    const r = await decideEntrada(deps({ puerta: async () => ({ blocked: true, try_anyway: true }), entrar: async () => ({ session: null, error: { status: 429 } }) }));
    expect(r).toEqual({ kind: "blocked" });
  });

  it("un admin (try_anyway) entra con la contraseña buena aunque el dispositivo esté bloqueado", async () => {
    const r = await decideEntrada(deps({ puerta: async () => ({ blocked: true, try_anyway: true }) }));
    expect(r.kind).toBe("ok");
  });

  it("y con la contraseña mala ve lo mismo que cualquiera: bloqueado (no se delata que es admin)", async () => {
    const anota = vi.fn(async () => ({ blocked: false, remaining: 3 }));
    const r = await decideEntrada(deps({ puerta: async () => ({ blocked: true, try_anyway: true }), entrar: async () => MALA, anota }));
    expect(r).toEqual({ kind: "blocked" });
    expect(estadoHttp(r)).toBe(423);
    expect(anota).toHaveBeenCalledWith(false);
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

describe("la IP real hacia Supabase (Sb-Forwarded-For)", () => {
  it("solo IPv4/IPv6 bien formadas", () => {
    expect(ipParaReenviar("70.121.44.8")).toBe("70.121.44.8");
    expect(ipParaReenviar("2001:db8::1")).toBe("2001:db8::1");
    expect(ipParaReenviar("::ffff:10.0.0.1")).toBe("::ffff:10.0.0.1");
    for (const x of ["ip-desconocida", "", null, "999.1.1.1", "1.2.3.4, 5.6.7.8", "1.2.3", "2001::db8::1", "<script>"]) expect(ipParaReenviar(x)).toBeNull();
  });
  it("se reenvía solo con la llave secreta nueva; sin ella, la anónima y sin cabecera", () => {
    expect(llaveDeEntrada("sb_secret_abc", "anon")).toEqual({ key: "sb_secret_abc", reenvia: true });
    expect(llaveDeEntrada("eyJ-legacy-service-role", "anon")).toEqual({ key: "anon", reenvia: false });
    expect(llaveDeEntrada(undefined, "anon")).toEqual({ key: "anon", reenvia: false });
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
  it("el aviso de intentos solo con 1 o 2", () => {
    expect([4, 3, 2, 1, 0, null].map((n) => quedanPocos(n))).toEqual([false, false, true, true, false, false]);
  });
});

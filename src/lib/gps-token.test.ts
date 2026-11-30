import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { firmaLlaveDeGps, verificaLlaveDeGps } from "./gps-token";

// Llaves del turno de GPS: la nueva se firma con GPS_TOKEN_SECRET; durante la transición también se aceptan las
// firmadas con SUPABASE_SERVICE_ROLE_KEY (las que ya están en los teléfonos). Ver el comentario en gps-token.ts.
const T0 = Date.parse("2026-11-29T12:00:00Z");
const NUEVO = "secreto-gps-nuevo";
const VIEJA = "llave-servicio-supabase";

const env = { gps: process.env.GPS_TOKEN_SECRET, svc: process.env.SUPABASE_SERVICE_ROLE_KEY };
beforeEach(() => {
  process.env.GPS_TOKEN_SECRET = NUEVO;
  process.env.SUPABASE_SERVICE_ROLE_KEY = VIEJA;
});
afterEach(() => {
  if (env.gps === undefined) delete process.env.GPS_TOKEN_SECRET; else process.env.GPS_TOKEN_SECRET = env.gps;
  if (env.svc === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = env.svc;
});

describe("llaves del turno de GPS con GPS_TOKEN_SECRET", () => {
  it("firma con GPS_TOKEN_SECRET y la llave nueva se acepta", () => {
    const { token } = firmaLlaveDeGps("chofer-1", T0);
    expect(verificaLlaveDeGps(token, T0 + 60_000)).toBe("chofer-1");
    // Firmada con el secreto nuevo: no es válida con la llave de servicio sola.
    expect(verificaLlaveDeGps(firmaLlaveDeGps("chofer-1", T0, VIEJA).token, T0)).toBe("chofer-1"); // transición
    expect(verificaLlaveDeGps(firmaLlaveDeGps("chofer-1", T0, "otra").token, T0)).toBeNull();
  });

  it("acepta durante la transición una llave firmada con SUPABASE_SERVICE_ROLE_KEY", () => {
    const vieja = firmaLlaveDeGps("chofer-2", T0, VIEJA).token; // como las que ya tienen los teléfonos
    expect(verificaLlaveDeGps(vieja, T0 + 3_600_000)).toBe("chofer-2");
  });

  it("sin la llave de servicio en el entorno, solo acepta GPS_TOKEN_SECRET", () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const vieja = firmaLlaveDeGps("chofer-3", T0, VIEJA).token;
    expect(verificaLlaveDeGps(vieja, T0)).toBeNull();
    expect(verificaLlaveDeGps(firmaLlaveDeGps("chofer-3", T0, NUEVO).token, T0)).toBe("chofer-3");
  });

  it("rechaza basura", () => {
    expect(verificaLlaveDeGps(null, T0)).toBeNull();
    expect(verificaLlaveDeGps(undefined, T0)).toBeNull();
    expect(verificaLlaveDeGps("", T0)).toBeNull();
    expect(verificaLlaveDeGps("no-es-una-llave", T0)).toBeNull();
    expect(verificaLlaveDeGps("abc.def", T0)).toBeNull();
    expect(verificaLlaveDeGps(".", T0)).toBeNull();
    const { token } = firmaLlaveDeGps("chofer-4", T0);
    const [p, s] = token.split(".");
    expect(verificaLlaveDeGps(`${p}x.${s}`, T0)).toBeNull(); // payload alterado
    expect(verificaLlaveDeGps(`${p}.${s.slice(0, -2)}AA`, T0)).toBeNull(); // firma alterada
  });

  it("rechaza una llave caducada", () => {
    const { token, expira } = firmaLlaveDeGps("chofer-5", T0);
    expect(verificaLlaveDeGps(token, expira)).toBe("chofer-5");
    expect(verificaLlaveDeGps(token, expira + 1)).toBeNull();
    const vieja = firmaLlaveDeGps("chofer-5", T0, VIEJA);
    expect(verificaLlaveDeGps(vieja.token, vieja.expira + 1)).toBeNull();
  });

  it("con una clave explícita solo verifica contra esa clave", () => {
    const { token } = firmaLlaveDeGps("chofer-6", T0, "clave-de-prueba");
    expect(verificaLlaveDeGps(token, T0, "clave-de-prueba")).toBe("chofer-6");
    expect(verificaLlaveDeGps(token, T0, NUEVO)).toBeNull();
    expect(verificaLlaveDeGps(token, T0, VIEJA)).toBeNull();
  });
});

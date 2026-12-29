import { describe, expect, it } from "vitest";
import { marcasDeCuenta } from "./apps-por-usuario";

const ahora = Date.parse("2026-12-29T05:00:00Z");
describe("Usuarios × apps: qué cuentas salen", () => {
  it("una activa sale siempre, y se dice si nunca se ha usado", () => {
    expect(marcasDeCuenta(null, undefined, ahora)).toEqual({ sale: true, bajaAbierta: null, nuncaEntro: false });
    expect(marcasDeCuenta(null, { last_sign_in_at: null }, ahora)).toEqual({ sale: true, bajaAbierta: null, nuncaEntro: true });
  });
  it("con baja sale solo si la cuenta sigue abierta", () => {
    const uso = "2026-12-28T22:00:00Z";
    expect(marcasDeCuenta("2026-11-06T06:00:00Z", { last_sign_in_at: uso }, ahora)).toEqual({ sale: true, bajaAbierta: "2026-11-06", nuncaEntro: false });
    expect(marcasDeCuenta("2026-11-06", { last_sign_in_at: uso, banned_until: "2126-01-01T00:00:00Z" }, ahora).sale).toBe(false);
    expect(marcasDeCuenta("2026-11-06", undefined, ahora).sale).toBe(false);
  });
});

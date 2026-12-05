import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { conFicha, esDeConfianza, fichasDe, firma } from "./confianza";

describe("ficha de dispositivo de confianza (D-1269)", () => {
  const S = "secreto-de-prueba";
  it("vale solo para ese dispositivo y esa cuenta", () => {
    const f = [firma(S, "dev-1234567", "brian@x.com")];
    expect(esDeConfianza(S, "dev-1234567", "brian@x.com", f)).toBe(true);
    expect(esDeConfianza(S, "dev-otro0000", "brian@x.com", f)).toBe(false);
    expect(esDeConfianza(S, "dev-1234567", "ana@x.com", f)).toBe(false);
    expect(esDeConfianza("otro", "dev-1234567", "brian@x.com", f)).toBe(false);
    expect(esDeConfianza(S, null, "brian@x.com", f)).toBe(false);
  });
  it("la cookie guarda varias cuentas, sin repetir, hasta 8", () => {
    let v = "";
    for (let i = 0; i < 10; i++) v = conFicha(S, "dev-1234567", `u${i}@x.com`, fichasDe(`rtg_trust=${v}`));
    v = conFicha(S, "dev-1234567", "u9@x.com", fichasDe(`a=1; rtg_trust=${v}`));
    const fs = fichasDe(`rtg_trust=${v}`);
    expect(fs).toHaveLength(8);
    expect(esDeConfianza(S, "dev-1234567", "u9@x.com", fs)).toBe(true);
    expect(esDeConfianza(S, "dev-1234567", "u0@x.com", fs)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { motivoObligatorio, notaAEnviar, notaValidaPara, reprogramacionValida } from "./reprogramar-orden";

describe("admin reprograma sin motivo (help request 2026-12-13)", () => {
  it("solo el admin queda libre del motivo", () => {
    expect(motivoObligatorio("admin")).toBe(false);
    for (const r of ["logistics", "manager", "sales", "warehouse", null, undefined]) expect(motivoObligatorio(r)).toBe(true);
  });
  it("nota vacía: vale para admin, no para los demás", () => {
    expect(notaValidaPara("", "admin")).toBe(true);
    expect(notaValidaPara("", "logistics")).toBe(false);
    expect(notaValidaPara("lluvia", "logistics")).toBe(true);
  });
  it("al admin sin nota se le manda un texto de 3+ letras que la base (173) acepta y queda en el historial", () => {
    expect(notaAEnviar("", "admin", "es")).toBe("sin motivo (admin)");
    expect(notaAEnviar("  ", "admin", "en")).toBe("no reason given (admin)");
    expect(notaAEnviar(" cliente  cerró ", "admin", "es")).toBe("cliente cerró");
    expect(notaAEnviar("", "sales", "es")).toBe("");
    expect(reprogramacionValida("2099-01-02", "2099-01-01", "2026-12-13", notaAEnviar("", "admin", "es"))).toBe(true);
    expect(reprogramacionValida("2099-01-02", "2099-01-01", "2026-12-13", notaAEnviar("", "logistics", "es"))).toBe(false);
  });
});

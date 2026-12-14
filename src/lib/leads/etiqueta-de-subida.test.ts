import { describe, expect, it } from "vitest";
import { etiquetaDeSubida } from "./semanas";

describe("etiquetaDeSubida", () => {
  it("usa el día de Chicago, formato corto", () => {
    expect(etiquetaDeSubida("2026-12-14T17:00:00Z", "es")).toBe("Subido 14 dic");
    expect(etiquetaDeSubida("2026-12-14T17:00:00Z", "en")).toBe("Uploaded Dec 14");
    // 03:00 UTC del 15 = 21:00 del 14 en Chicago
    expect(etiquetaDeSubida("2026-12-15T03:00:00Z", "es")).toBe("Subido 14 dic");
  });
  it("sin imported_at no hay etiqueta", () => {
    expect(etiquetaDeSubida(null, "es")).toBeNull();
    expect(etiquetaDeSubida("basura", "es")).toBeNull();
  });
});

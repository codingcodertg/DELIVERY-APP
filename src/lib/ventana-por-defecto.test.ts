import { describe, expect, it } from "vitest";
import { ventanaPorDefecto } from "./delivery-windows";
import { facturaVacia } from "./formulario-nuevo-borrador";

// Roberto, 2026-12-10: «Time window should default to 830-530».
describe("ventana por defecto del formulario nuevo", () => {
  it("la factura nueva arranca en Todo el día 8:30-5:30", () => {
    expect(facturaVacia().delivery_windows).toBe("0830-1730");
  });
  it("sin fecha: 8:30-5:30; entre semana: 8:30-5:30; sábado: la de sábado", () => {
    expect(ventanaPorDefecto("", "")).toBe("0830-1730");
    expect(ventanaPorDefecto("2026-12-15", "")).toBe("0830-1730"); // martes
    expect(ventanaPorDefecto("2026-12-19", "0830-1730")).toBe("0830-1530"); // sábado
    expect(ventanaPorDefecto("2026-12-21", "0830-1530")).toBe("0830-1730"); // de sábado a lunes
  });
  it("no pisa una ventana elegida a mano", () => {
    expect(ventanaPorDefecto("2026-12-15", "0800-1000")).toBe("0800-1000");
    expect(ventanaPorDefecto("", "0800-1000")).toBe("0800-1000");
  });
});

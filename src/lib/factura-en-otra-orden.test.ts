import { describe, expect, it, vi } from "vitest";
import { facturaEnOtraOrden } from "./factura-en-otra-orden";

describe("facturaEnOtraOrden", () => {
  const fila = { order_no: 7, order_code: null, order_suffix: null };
  it("ventas pregunta a la base, sin espacios, y recibe el número de la orden", async () => {
    const rpc = vi.fn(async () => ({ data: [fila], error: null }));
    expect(await facturaEnOtraOrden(rpc, { role: "sales" }, " F-1 ", "id")).toEqual({ ...fila, invoice_num: "F-1" });
    expect(rpc).toHaveBeenCalledWith("factura_en_otra_orden", { p_factura: "F-1", p_excluir: "id" });
  });
  it("los demás roles, o sin factura, no preguntan", async () => {
    const rpc = vi.fn(async () => ({ data: [fila], error: null }));
    for (const [rol, f] of [["accounting", "F-1"], ["driver", "F-1"], ["sales", "  "]]) expect(await facturaEnOtraOrden(rpc, { role: rol }, f)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("es un aviso: si la función falta o falla, se sigue sin él", async () => {
    expect(await facturaEnOtraOrden(async () => ({ data: null, error: { code: "PGRST202" } }), { role: "sales" }, "F-1")).toBeNull();
    expect(await facturaEnOtraOrden(async () => { throw new Error("red"); }, { role: "sales" }, "F-1")).toBeNull();
  });
});

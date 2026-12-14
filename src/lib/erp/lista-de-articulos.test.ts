import { describe, expect, it } from "vitest";
import { estadoDeLista, puedeDecidir, esDescontinuado, propuesto, similares, cambia, type Prod } from "./lista-de-articulos";

describe("Item Creation List — estados sobre product_requests", () => {
  it("borrador / pendiente / aprobada / rechazada", () => {
    expect(estadoDeLista({ status: "pending", requester_status: "not_ready" })).toBe("draft");
    expect(estadoDeLista({ status: "pending", requester_status: "ready" })).toBe("pending_approval");
    expect(estadoDeLista({ status: "pending" })).toBe("pending_approval");
    expect(estadoDeLista({ status: "approved", requester_status: "ready" })).toBe("approved");
    expect(estadoDeLista({ status: "rejected", requester_status: "not_ready" })).toBe("rejected");
  });
  it("solo manager+ decide, y solo lo pendiente y listo", () => {
    const r = { status: "pending", requester_status: "ready" };
    expect(puedeDecidir(r, true)).toBe(true);
    expect(puedeDecidir(r, false)).toBe(false);
    expect(puedeDecidir({ status: "pending", requester_status: "not_ready" }, true)).toBe(false);
    expect(puedeDecidir({ status: "approved" }, true)).toBe(false);
  });
});

const p = (id: number, x: Partial<Prod>): Prod => ({ id, sku: "S" + id, name: "N" + id, status: "active", record_status: "published", ...x });

describe("comparar y descontinuar", () => {
  it("descontinuado por estado o por la solicitud", () => {
    expect(esDescontinuado({ type: "discontinue" }, null)).toBe(true);
    expect(esDescontinuado({ type: "edit" }, p(1, { status: "discontinued" }))).toBe(true);
    expect(esDescontinuado({ type: "edit" }, p(1, {}))).toBe(false);
  });
  it("propuesto: edit pone el payload encima; discontinue cambia el estado", () => {
    const a = p(1, { price: 3 });
    expect(propuesto({ type: "edit", payload: { price: 4 } }, a).price).toBe(4);
    expect(propuesto({ type: "discontinue", payload: {} }, a).status).toBe("discontinued");
    expect(propuesto({ type: "reactivate", payload: null }, a).status).toBe("active");
  });
  it("similares: mismo material y al menos dos coincidencias, sin el propio ni borradores", () => {
    const obj = { id: 9, material: "Porcelain", size_in: "12x24", color1: "White" };
    const cat = [
      p(1, { material: "Porcelain", size_in: "12x24", color1: "Gray" }),
      p(2, { material: "Porcelain", size_in: "12x24", color1: "White" }),
      p(3, { material: "Ceramic", size_in: "12x24", color1: "White" }),
      p(4, { material: "Porcelain", size_in: "12x24", color1: "White", record_status: "draft" }),
      p(9, { material: "Porcelain", size_in: "12x24", color1: "White" }),
    ];
    expect(similares(obj, cat).map((x) => x.id)).toEqual([2, 1]);
  });
  it("cambia: vacío y null son lo mismo", () => {
    expect(cambia("", null)).toBe(false);
    expect(cambia(3, "3")).toBe(false);
    expect(cambia("a", "b")).toBe(true);
  });
});

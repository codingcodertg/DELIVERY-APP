import { describe, it, expect } from "vitest";
import { debioCobrar, tarifaPorVendedor, totalDeVendedores, TARIFA_VIGENTE_DESDE } from "@/lib/tarifa-por-vendedor";
import type { Delivery } from "@/lib/types";

// McAllen, dentro del polígono LOCAL.
const PIN = { delivery_lat: 26.2034, delivery_lng: -98.23 };
const o = (over: Partial<Delivery>): Delivery => ({
  id: Math.random().toString(36).slice(2), stage: "delivered", order_type: "Customer", store: "RDZ McAllen",
  delivery_address: "123 Main St, McAllen TX", delivery_date: "2026-12-05", route_miles: 5, delivery_fee: 100,
  fee_discounted: false, created_by: "u1", assigned_sales_rep: null, ...PIN, ...over,
} as unknown as Delivery);
const nombres = (id: string | null) => ({ u1: "Ana", u2: "Beto" } as Record<string, string>)[id ?? ""] ?? null;

describe("debioCobrar", () => {
  it("local corto: lista 100, descuento 80", () => {
    expect(debioCobrar(o({}))).toEqual({ debio: 100, motivo: "ok" });
    expect(debioCobrar(o({ fee_discounted: true }))).toEqual({ debio: 80, motivo: "ok" });
  });
  it("local medio: 105 + 0.8 × 20 = 121 → 120", () => {
    expect(debioCobrar(o({ route_miles: 20 })).debio).toBe(120);
  });
  it("antes de la tabla vigente no se evalúa", () => {
    expect(debioCobrar(o({ delivery_date: "2026-11-20" })).motivo).toBe("antes");
    expect(TARIFA_VIGENTE_DESDE).toBe("2026-12-03");
  });
  it("sin millas o con millas imposibles: sin cálculo, nunca $0", () => {
    expect(debioCobrar(o({ route_miles: null }))).toEqual({ debio: null, motivo: "sin-calculo" });
    expect(debioCobrar(o({ route_miles: 900 })).motivo).toBe("sin-calculo");
  });
});

describe("tarifaPorVendedor", () => {
  it("perdido suma solo lo que faltó; lo de más va aparte; canceladas y traslados fuera", () => {
    const filas = tarifaPorVendedor([
      o({ delivery_fee: 60 }),                       // faltan 40
      o({ delivery_fee: 130 }),                      // 30 de más
      o({ delivery_fee: 50, stage: "canceled" }),    // fuera
      o({ delivery_fee: 0, order_type: "Transfer" }),// fuera: no cobra
      o({ delivery_fee: 70, delivery_date: "2026-11-01" }), // antes
      o({ delivery_fee: 90, route_miles: null }),    // sin cálculo
      o({ delivery_fee: 80, created_by: "u9", assigned_sales_rep: "u2" }), // de Beto: faltan 20
    ], nombres);
    const ana = filas.find((f) => f.vendedor === "Ana")!;
    expect(ana).toMatchObject({ ordenes: 4, cobrado: 350, evaluadas: 2, debio: 200, perdido: 40, deMas: 30, bajoTabla: 1, antes: 1, sinCalculo: 1 });
    expect(filas.find((f) => f.vendedor === "Beto")).toMatchObject({ ordenes: 1, perdido: 20 });
    expect(filas[0].vendedor).toBe("Ana");
    expect(totalDeVendedores(filas)).toMatchObject({ ordenes: 5, perdido: 60, cobrado: 430 });
  });
  it("un id sin nombre se enseña recortado, no el uuid entero", () => {
    const [f] = tarifaPorVendedor([o({ created_by: "dd29c061-6162-4ac9-8afb-adcc7505f10b" })], nombres);
    expect(f.vendedor).toBe("? dd29c061");
  });
});

describe("ayuda 92ef5e9d: las cifras del panel cuadran", () => {
  it("cobrado (evaluadas) − debió = de más − perdido; lo de más no tapa lo perdido", () => {
    const [f] = tarifaPorVendedor([o({ delivery_fee: 60 }), o({ delivery_fee: 500 }), o({ delivery_fee: 70, delivery_date: "2026-11-01" })], nombres);
    expect(f.perdido).toBe(40);
    expect(f.deMas).toBe(400);
    expect(f.cobrado).toBe(630);
    expect(f.cobradoEvaluado).toBe(560);
    expect(f.cobradoEvaluado - f.debio).toBe(f.deMas - f.perdido);
  });
});

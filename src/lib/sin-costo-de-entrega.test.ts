import { describe, expect, it } from "vitest";
import { noFeeCharged } from "./attention";
import { CUENTA_DE_MOSTRADOR_EN, esCuentaDeMostrador } from "./customer-type";
import { sinCostoDeEntrega } from "./tarifa-minima";
import type { OrderTypeRules } from "./required";
import type { Delivery } from "./types";

const reglas = {
  Customer: { storeToStore: false, docRef: "invoice" }, Other: { docRef: "none" },
  Intertienda: { storeToStore: true, docRef: "po", homeIsDestination: true }, Transfer: { storeToStore: true, docRef: "estimate" },
} as unknown as OrderTypeRules;

describe("stock para tienda y Transfer no llevan costo de entrega", () => {
  it("solo esos dos", () => {
    expect(["Intertienda", "Transfer", "Customer", "Other", "", null].map((x) => sinCostoDeEntrega(x, reglas))).toEqual([true, true, false, false, false, false]);
  });
  it("no salen en «sin tarifa»; un cliente sí", () => {
    const o = (order_type: string) => ({ id: order_type, stage: "approved", order_type, delivery_fee: null }) as unknown as Delivery;
    expect(noFeeCharged([o("Intertienda"), o("Transfer"), o("Customer")], reglas).map((d) => d.id)).toEqual(["Customer"]);
  });
});

it("la venta de mostrador se lee «Walk-in» y el nombre viejo se reconoce", () => {
  expect(CUENTA_DE_MOSTRADOR_EN).toBe("Walk-in");
  expect(["walk-in", "Counter sale", "Venta al mostrador", "Constructora Uno"].map(esCuentaDeMostrador)).toEqual([true, true, true, false]);
});

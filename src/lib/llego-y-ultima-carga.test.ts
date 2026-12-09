import { describe, expect, it } from "vitest";
import type { Delivery } from "./types";
import { ordenesQueLlegaron, PESTANA_LLEGO } from "./llego-pestana";
import { filasDeOrdenes, cuentasDeOrdenes } from "./filas-de-ordenes";
import { pastillasDeOrdenes } from "./pastillas-de-ordenes";
import { ultimaCarga, textoDeUltimaCarga } from "./leads/ultima-carga";

const reglas = { Intertienda: { storeToStore: true, homeIsDestination: true }, Customer: { storeToStore: false } };
const ahora = new Date("2026-12-08T18:00:00Z");
const o = (p: Partial<Delivery>): Delivery => ({ id: "x", stage: "delivered", order_type: "Intertienda", delivery_name: "RDZ Pharr", pod_delivered_at: "2026-12-08T15:00:00Z", delivery_date: "2026-12-08", relay_step: null, ...p } as Delivery);

describe("«Llegó»: lo que llegó de otra tienda a las mías", () => {
  const lista = [
    o({ id: "1" }),
    o({ id: "2", stage: "picked_up" as Delivery["stage"] }),
    o({ id: "3", order_type: "Customer" }),
    o({ id: "4", order_type: "Customer", relay_step: 1 }),
    o({ id: "5", delivery_name: "RDZ McAllen" }),
    o({ id: "6", pod_delivered_at: "2026-11-20T15:00:00Z", delivery_date: "2026-11-20" }),
  ];
  it("entregada, de tienda a tienda (o paso A de relevo), a mi tienda y reciente", () => {
    expect(ordenesQueLlegaron(lista, { reglas, misTiendas: ["rdz pharr"], ahora }).map((d) => d.id).sort()).toEqual(["1", "4"]);
  });
  it("admin y logística (null) ven todas las tiendas", () => {
    expect(ordenesQueLlegaron(lista, { reglas, misTiendas: null, ahora }).map((d) => d.id).sort()).toEqual(["1", "4", "5"]);
  });
  it("la pastilla sale y cuenta lo mismo que enseña", () => {
    const llegadas = ordenesQueLlegaron(lista, { reglas, misTiendas: null, ahora });
    const listas = { visibles: [], conPendientes: [], atrasadas: [], llegadas };
    const c = cuentasDeOrdenes(listas, PESTANA_LLEGO, () => true, reglas);
    expect(filasDeOrdenes(listas, PESTANA_LLEGO, () => false, reglas)).toHaveLength(c[PESTANA_LLEGO]);
    const p = pastillasDeOrdenes({ etapas: [], todasAprueban: false, cuentas: c, filtro: PESTANA_LLEGO, pendientesSinTienda: false });
    expect(p[p.length - 1]).toMatchObject({ key: PESTANA_LLEGO, cuenta: 3, activa: true });
  });
});

describe("Leads: última carga", () => {
  it("toma la fecha más nueva de last_seen_at o imported_at", () => {
    expect(ultimaCarga([{ imported_at: "2026-11-24T10:00:00Z" }, { last_seen_at: "2026-12-01T14:48:12Z", imported_at: "2026-11-17T10:00:00Z" }])).toBe("2026-12-01T14:48:12Z");
    expect(ultimaCarga([])).toBeNull();
    expect(textoDeUltimaCarga(null, "en")).toBe("no imports yet");
  });
});

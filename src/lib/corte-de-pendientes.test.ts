import { describe, expect, it } from "vitest";
import { planDeCorte, yaPasoAlgunCorte } from "@/lib/corte-de-pendientes";

const orden = { id: "d1", order_no: 101, order_code: null, created_by: "s1", assigned_sales_rep: null };

describe("la escalada de la hora de corte (servidor)", () => {
  it("antes del corte, nada", () => {
    expect(yaPasoAlgunCorte("15:59", "16:00", "17:00")).toBe(false);
    expect(planDeCorte({ ahora: "15:59", corteGerentes: "16:00", corteVentas: "17:00", pendientes: [orden], gerentes: ["m1"] })).toEqual([]);
  });
  it("pasado el de gerentes: a cada gerente, con texto en los dos idiomas y la misma clave que usaba el navegador", () => {
    const p = planDeCorte({ ahora: "16:00", corteGerentes: "16:00", corteVentas: "17:00", pendientes: [orden], gerentes: ["m1", "m2"] });
    expect(p).toHaveLength(1);
    expect(p[0].clave).toBe("d1:mgr:16:00");
    expect(p[0].seeds.map((s) => s.user_id)).toEqual(["m1", "m2"]);
    expect(p[0].seeds[0]).toMatchObject({ kind: "pending_deadline_manager", message: "Order #101 is still pending approval and needs immediate action", message_es: "La orden #101 sigue esperando aprobación y necesita atención inmediata" });
  });
  it("pasado el de ventas: también a su vendedor (el asignado gana)", () => {
    const p = planDeCorte({ ahora: "17:30", corteGerentes: "16:00", corteVentas: "17:00", pendientes: [{ ...orden, assigned_sales_rep: "s2" }], gerentes: [] });
    expect(p.map((x) => x.clave)).toEqual(["d1:sales:17:00"]);
    expect(p[0].seeds[0].user_id).toBe("s2");
  });
});

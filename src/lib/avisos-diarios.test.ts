import { describe, expect, it } from "vitest";
import { nombreParaComparar, planResumenDeMerma, planSinFecha, planSinLlamadas, trabajosDeLaHora } from "@/lib/avisos-diarios";

describe("avisos diarios de la matriz (2026-12-07)", () => {
  it("qué toca a cada hora de Texas", () => {
    expect(trabajosDeLaHora(18, 3)).toEqual(["merma"]);
    expect(trabajosDeLaHora(9, 3)).toEqual(["sin_fecha", "sin_llamadas"]);
    expect(trabajosDeLaHora(9, 1)).toEqual(["sin_fecha"]); // lunes: las 24 h de atrás son domingo
    expect(trabajosDeLaHora(9, 0)).toEqual(["sin_fecha"]);
    expect(trabajosDeLaHora(12, 3)).toEqual([]);
  });

  it("merma: gerente de esa tienda y todo AP; sin merma, nada", () => {
    const personas = [
      { id: "g1", role: "manager", store: "RDZ Pharr" }, { id: "g2", role: "manager", store: "RDZ McAllen" },
      { id: "ap", role: "accounting", store: null }, { id: "v", role: "sales", store: "RDZ Pharr" },
    ];
    expect(planResumenDeMerma({ mermaDeHoy: [], personas })).toEqual([]);
    const s = planResumenDeMerma({ mermaDeHoy: [{ store: "RDZ Pharr" }, { store: "RDZ Pharr" }], personas });
    expect(s.map((x) => x.user_id).sort()).toEqual(["ap", "g1"]);
    expect(s.find((x) => x.user_id === "g1")!.message).toBe("Scrap today at RDZ Pharr: 2 reports");
    expect(s.every((x) => x.kind === "scrap_daily_summary")).toBe(true);
  });

  it("sin fecha: al vendedor asignado (o a quien la creó), una sola vez por orden", () => {
    const ordenes = [
      { id: "a", order_no: 1, created_by: "c", assigned_sales_rep: "v" },
      { id: "b", order_no: 2, created_by: "c", assigned_sales_rep: null },
      { id: "z", order_no: 3, created_by: "c", assigned_sales_rep: null },
    ];
    const s = planSinFecha({ ordenes, yaAvisadas: new Set(["z"]) });
    expect(s.map((x) => [x.delivery_id, x.user_id])).toEqual([["a", "v"], ["b", "c"]]);
    expect(s[0].kind).toBe("no_delivery_date_7d");
  });

  it("los nombres se comparan sin acentos (RingCentral escribe «Briseno»)", () => {
    expect(nombreParaComparar(" Juan Briseño ")).toBe(nombreParaComparar("juan briseno"));
  });

  it("sin llamadas: el vendedor sin llamada ni nota, y el resumen a su gerente", () => {
    const s = planSinLlamadas({
      vendedores: [
        { id: "v1", role: "sales", store: "A", full_name: "Ana Paz" },
        { id: "v2", role: "sales", store: "A", full_name: "Beto Ruiz" },
        { id: "v3", role: "sales", store: "A", full_name: "Cora Diaz" },
      ],
      gerentes: [{ id: "g", role: "manager", store: "A" }, { id: "g2", role: "manager", store: "B" }],
      conLlamada: new Set(["ana paz"]),
      conNota: new Set(["v2"]),
    });
    expect(s.map((x) => [x.user_id, x.kind])).toEqual([["v3", "no_calls_24h"], ["g", "no_calls_24h_manager"]]);
    expect(s[1].message).toContain("Cora Diaz");
  });
});

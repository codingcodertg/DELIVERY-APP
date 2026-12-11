import { describe, expect, it } from "vitest";
import { correoDelReinicio, duenoDeLosAvisos, DUENO_DE_LOS_AVISOS_DE_SISTEMA, KIND_REINICIO_DE_SUPABASE, planReinicioDeSupabase, planResumenDeMerma, planSinFecha, trabajosDeLaHora } from "@/lib/avisos-diarios";

describe("avisos diarios de la matriz (2026-12-07)", () => {
  it("qué toca a cada hora de Texas", () => {
    expect(trabajosDeLaHora(18)).toEqual(["merma"]);
    expect(trabajosDeLaHora(9)).toEqual(["sin_fecha"]);
    expect(trabajosDeLaHora(12)).toEqual([]);
  });

  it("reinicio de Supabase: solo domingo a las 21 de Texas, al dueño, campana + correo", () => {
    expect(trabajosDeLaHora(21, "Sun")).toEqual(["reinicio_supabase"]);
    expect(trabajosDeLaHora(21, "Sat")).toEqual([]);
    expect(trabajosDeLaHora(21)).toEqual([]);
    expect(trabajosDeLaHora(20, "Sun")).toEqual([]);
    expect(duenoDeLosAvisos({})).toBe(DUENO_DE_LOS_AVISOS_DE_SISTEMA);
    expect(duenoDeLosAvisos({ AVISO_DUENO_ID: " x " })).toBe("x");
    const [s] = planReinicioDeSupabase("d1");
    expect(s).toMatchObject({ user_id: "d1", kind: KIND_REINICIO_DE_SUPABASE, delivery_id: null });
    expect(s.message_es).toContain("Restart project");
    expect(correoDelReinicio().texto).toContain("/api/salud-base");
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
});

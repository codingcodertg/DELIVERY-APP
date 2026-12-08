import { describe, expect, it } from "vitest";
import { avisosDeCorreccion, correccionDePallets, puedeCorregirPallets } from "./corregir-pallets";
import type { Profile, Stage, UserRole } from "./types";

const STAGES: Stage[] = ["draft", "pending", "approved", "fulfilling", "ready", "picked_up", "delivered", "canceled", "rejected"];

describe("puedeCorregirPallets", () => {
  it("solo en ready, y solo los roles que el guard deja editar ahí", () => {
    for (const r of ["admin", "manager", "accounting", "logistics", "warehouse"] as UserRole[]) {
      for (const s of STAGES) expect(puedeCorregirPallets(r, s)).toBe(s === "ready");
    }
  });
  it("ventas nunca", () => {
    for (const s of STAGES) expect(puedeCorregirPallets("sales", s)).toBe(false);
  });
  it("el chofer: solo en SU orden y lista (380)", () => {
    for (const s of STAGES) expect(puedeCorregirPallets("driver", s, { miNombre: "Steven", asignado: "Steven" })).toBe(s === "ready");
    expect(puedeCorregirPallets("driver", "ready", { miNombre: "Steven", asignado: "Otro" })).toBe(false);
    expect(puedeCorregirPallets("driver", "ready", { miNombre: "Steven", asignado: null })).toBe(false);
    expect(puedeCorregirPallets("driver", "ready", { miNombre: null, asignado: null })).toBe(false);
    expect(puedeCorregirPallets("driver", "ready")).toBe(false);
  });
});

describe("correccionDePallets", () => {
  const pedido = { actual_pallets: 5, est_pallets: 6, order_code: "FY171", order_no: 2031 };
  it("el caso de Roberto: 5 → 10, solo el real", () => {
    const c = correccionDePallets(pedido, "10", "otra factura 172951", "Baudelio Sepeda")!;
    expect(c.parche).toEqual({ actual_pallets: 10 });
    expect(c.antes).toBe(5);
    expect(c.aviso.en).toBe("Baudelio Sepeda changed the pallets on FY171: 5 → 10 — otra factura 172951. Check the route and the truck.");
    expect(c.aviso.es).toBe("Baudelio Sepeda cambió los pallets de FY171: 5 → 10 — otra factura 172951. Revisa la ruta y el camión.");
  });
  it("sin motivo no pone el guion", () => {
    expect(correccionDePallets(pedido, "8", "  ", "W")!.aviso.en).toBe("W changed the pallets on FY171: 5 → 8. Check the route and the truck.");
  });
  it("sin real cuenta desde el estimado; el estimado no se toca", () => {
    const c = correccionDePallets({ ...pedido, actual_pallets: null }, "6", "", "W")!;
    expect(c.antes).toBe(6);
    expect(c.parche).toEqual({ actual_pallets: 6 });
  });
  it("rechaza vacío, cero, negativo, texto y el mismo número", () => {
    for (const v of ["", " ", "0", "-2", "abc"]) expect(correccionDePallets(pedido, v, "", "W")).toBeNull();
    expect(correccionDePallets(pedido, "5", "", "W")).toBeNull();
  });
  it("acepta fracciones como el resto de la app", () => {
    expect(correccionDePallets(pedido, "5.5", "", "W")!.parche.actual_pallets).toBe(5.5);
  });
});

describe("avisosDeCorreccion", () => {
  const u = (id: string, role: UserRole, full_name = id, left_at: string | null = null) => ({ id, role, full_name, left_at }) as Profile;
  const sup = (id: string) => ({ ...u(id, "warehouse"), permissions: ["warehouse_ops_supervisor"] }) as Profile;
  const users = [u("l1", "logistics"), u("l2", "logistics", "l2", "2020-01-01"), sup("w1"), u("w2", "warehouse"), u("d1", "driver", "Julio Jijon"), u("d2", "driver", "Otro"), u("a1", "admin")];
  const m = { en: "m", es: "m-es" };
  it("logística activa; ya no el chofer asignado (matriz 2026-12-07); no a quien corrige (almacén)", () => {
    const s = avisosDeCorreccion({ pedido: { id: "x", order_no: 7, assigned_driver: "Julio Jijon" }, users, yoId: "w1", mensaje: m });
    expect(s.map((n) => n.user_id).sort()).toEqual(["l1"]);
    expect(s.every((n) => n.kind === "pallets_corrected" && n.delivery_id === "x" && n.order_no === 7 && n.message === "m" && n.message_es === "m-es")).toBe(true);
  });
  it("si corrige otra persona, el SUPERVISOR de almacén también se entera (el asociado no)", () => {
    const s = avisosDeCorreccion({ pedido: { id: "x", order_no: 7, assigned_driver: null }, users, yoId: "l1", mensaje: m });
    expect(s.map((n) => n.user_id)).toEqual(["w1"]);
  });
  it("ya no al vendedor de la orden (matriz 2026-12-07, lista de quitados)", () => {
    const vend = [...users, u("s1", "sales"), u("s2", "sales")];
    const s = avisosDeCorreccion({ pedido: { id: "x", order_no: 7, assigned_driver: null, created_by: "s1", assigned_sales_rep: "s2" }, users: vend, yoId: "w1", mensaje: m });
    expect(s.map((n) => n.user_id).sort()).toEqual(["l1"]);
  });
});

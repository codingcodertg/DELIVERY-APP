import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { sePuedePartirAMano, sePuedenEditarLasCargas, parteOtraCarga, pedidoDeEdicion, validaEdicion, type CargaMinima } from "./cargas-partidas";

// 370 · El dueño, 2026-12-02: partir a mano CUALQUIER orden entera en 2 o 3+ cargas; solo admin y gerente de logística.
const o = (extra: Partial<CargaMinima> = {}): CargaMinima => ({ id: "x", order_no: 500, order_suffix: null, est_pallets: 6, actual_pallets: null, stage: "approved", ...extra });

describe("370 · partir a mano una orden entera", () => {
  it("solo admin y logistics; ni gerente, ni accounting, ni ventas", () => {
    const d = o();
    expect(sePuedePartirAMano(d, [d], "admin")).toBe(true);
    expect(sePuedePartirAMano(d, [d], "logistics")).toBe(true);
    for (const r of ["manager", "accounting", "sales", "warehouse", "driver", null]) expect(sePuedePartirAMano(d, [d], r)).toBe(false);
  });
  it("solo entera, pendiente de ruta, no relevo y con 2 pallets o más", () => {
    expect(sePuedePartirAMano(o({ est_pallets: 1 }), [], "admin")).toBe(false);
    expect(sePuedePartirAMano(o({ est_pallets: 2 }), [], "admin")).toBe(true);
    expect(sePuedePartirAMano(o({ stage: "out_for_delivery" }), [], "admin")).toBe(false);
    expect(sePuedePartirAMano(o({ order_suffix: "a" }), [], "admin")).toBe(false);
    expect(sePuedePartirAMano(o({ relay_step: 1 }), [], "admin")).toBe(false);
    expect(sePuedePartirAMano(o(), [o(), o({ id: "y", order_suffix: "b" })], "admin")).toBe(false);
  });
  it("una ya partida sigue con su regla de siempre (gerente incluido)", () => {
    const a = o({ order_suffix: "a" }), b = o({ id: "y", order_suffix: "b" });
    expect(sePuedenEditarLasCargas(a, [a, b], "manager")).toBe(true);
  });
  it("el cuadro empieza con una carga = total y «+ Partir otra carga» pide nuevas a editar_cargas", () => {
    const actuales = [{ id: "x", pallets: 7 }];
    const filas = parteOtraCarga(parteOtraCarga([{ id: "x", pallets: 7 }])!)!;
    expect(validaEdicion(actuales, filas)).toEqual({ ok: true });
    const p = pedidoDeEdicion(actuales, filas);
    expect(p.cargas).toEqual([{ id: "x", pallets: 2 }]);
    expect(p.nuevas.reduce((s, n) => s + n, 0) + 2).toBe(7);
    expect(p.quitar).toEqual([]);
  });
});

describe("370 · la migración", () => {
  const m = readFileSync("supabase/migrations/370_partir_a_mano.sql", "utf8").replace(/\r\n/g, "\n");
  it("re-crea editar_cargas con el guarda de la orden entera, sin security definer", () => {
    expect(m).toContain("CREATE OR REPLACE FUNCTION public.editar_cargas(p_cargas uuid[]");
    expect(m).toContain("if f.order_suffix is null and not coalesce(public.current_user_role() in ('admin', 'logistics'), false) then");
    expect(m).toContain(" LANGUAGE plpgsql\n SET search_path TO 'public'\nAS $$");
  });
  it("el checksum declarado es el del cuerpo", () => {
    const sum = createHash("sha256").update(m.split("-- @ledger-below")[0], "utf8").digest("hex");
    expect(m).toContain(`values ('370_partir_a_mano.sql', '${sum}')`);
  });
});

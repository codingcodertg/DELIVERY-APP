import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mensajeDeJuntar, porQueNoSeJuntan, principalPropuesta, puedeJuntarOrdenes, resultadoDeJuntar } from "./juntar-ordenes";
import type { Delivery } from "./types";

/** 373 (el dueño, 2026-12-02): juntar órdenes del mismo cliente, dirección y fecha. */
const REGLAS = { Transfer: { storeToStore: true, docRef: "estimate" as const } };
const o = (x: Partial<Delivery>): Delivery => ({
  id: "x", order_no: 1, order_code: null, order_suffix: null, relay_step: null, stage: "approved", order_type: "Delivery", store: "Pharr",
  account: "ACME Homes", customer_id: null, delivery_address: "100 Main St, Pharr TX", delivery_date: "2026-12-04", is_training: false,
  invoice_num: "A1", invoices_extra: null, est_pallets: 6, actual_pallets: null, delivery_fee: 80, po2: null, so_num: null, ...x,
} as unknown as Delivery);
const A = o({ id: "a", order_no: 139, order_code: "FY139", invoice_num: "52158" });
const B = o({ id: "b", order_no: 140, order_code: "FY140", invoice_num: "52160", est_pallets: 5, delivery_address: "  100 main st,  Pharr TX ", account: "acme homes" });

describe("juntar órdenes (373)", () => {
  it("solo admin y logística", () => {
    expect(puedeJuntarOrdenes("admin")).toBe(true);
    expect(puedeJuntarOrdenes("logistics")).toBe(true);
    for (const r of ["manager", "sales", "accounting", "driver", "warehouse", null]) expect(puedeJuntarOrdenes(r)).toBe(false);
  });

  it("mismo cliente, dirección y fecha (sin mayúsculas ni espacios de más): se puede", () => {
    expect(porQueNoSeJuntan(A, [B], REGLAS)).toBeNull();
  });

  it("bloquea otra fecha, otra dirección, otro cliente, otra tienda", () => {
    expect(porQueNoSeJuntan(A, [{ ...B, delivery_date: "2026-12-05" }], REGLAS)?.en).toMatch(/delivery date/);
    expect(porQueNoSeJuntan(A, [{ ...B, delivery_date: null } as unknown as Delivery], REGLAS)?.en).toMatch(/delivery date/);
    expect(porQueNoSeJuntan(A, [{ ...B, delivery_address: "200 Other" }], REGLAS)?.en).toMatch(/address/);
    expect(porQueNoSeJuntan(A, [{ ...B, account: "Other" }], REGLAS)?.en).toMatch(/customer/);
    expect(porQueNoSeJuntan({ ...A, customer_id: 1 } as Delivery, [{ ...B, customer_id: 2 } as Delivery], REGLAS)?.en).toMatch(/customer/);
    expect(porQueNoSeJuntan(A, [{ ...B, store: "Edinburg" }], REGLAS)?.en).toMatch(/store/);
  });

  it("bloquea anuladas, relevos, cargas partidas, tienda a tienda; una entregada solo como principal", () => {
    expect(porQueNoSeJuntan(A, [{ ...B, stage: "canceled" }], REGLAS)?.en).toMatch(/canceled/);
    expect(porQueNoSeJuntan(A, [{ ...B, relay_step: 1, order_suffix: "a" }], REGLAS)?.en).toMatch(/relay/);
    expect(porQueNoSeJuntan(A, [{ ...B, order_suffix: "b" }], REGLAS)?.en).toMatch(/split load/);
    expect(porQueNoSeJuntan(A, [{ ...B, order_type: "Transfer" }], REGLAS)?.en).toMatch(/store-to-store/);
    expect(porQueNoSeJuntan(A, [{ ...B, stage: "delivered" }], REGLAS)?.en).toMatch(/main one/);
    expect(porQueNoSeJuntan({ ...A, stage: "delivered" }, [B], REGLAS)).toBeNull();
    expect(principalPropuesta([A, { ...B, stage: "delivered" }])?.id).toBe("b");
    expect(principalPropuesta([B, A])?.id).toBe("a");
  });

  it("el resultado: facturas agregadas sin repetir, pallets y cargo sumados, PO unidas", () => {
    const r = resultadoDeJuntar({ ...A, invoices_extra: ["X9"], po2: "P1" }, [{ ...B, invoices_extra: ["#x9", "52158"], po2: "p1" }, { ...B, id: "c", order_no: 141, invoice_num: "C3", delivery_fee: null, actual_pallets: 2, po2: "P2" }]);
    expect(r.facturasExtra).toEqual(["X9", "52160", "C3"]);
    expect(r.nuevas).toEqual(["52160", "C3"]);
    expect(r.pallets).toBe(6 + 5 + 2);
    expect(r.cargo).toBe(160);
    expect(r.po).toBe("P1, P2");
    expect(resultadoDeJuntar({ ...A, delivery_fee: null }, [{ ...B, delivery_fee: null }]).cargo).toBeNull();
  });

  it("los errores de la base se dicen sin el código", () => {
    expect(mensajeDeJuntar("JUNTAR_FECHA: #FY140 has a different (or no) delivery date", "en")).toBe("#FY140 has a different (or no) delivery date");
    expect(mensajeDeJuntar("JUNTAR_FORBIDDEN: only admin or logistics merge orders", "es")).toMatch(/Solo admin/);
    expect(mensajeDeJuntar("otra cosa", "en")).toBeNull();
  });

  it("la migración 373: definer, rol, marca en el guard, invariante de entregadas intacta", () => {
    const sql = readFileSync("supabase/migrations/373_juntar_ordenes.sql", "utf8");
    expect(sql).toMatch(/function public\.juntar_ordenes\(p_principal uuid, p_otras uuid\[\]\)\s+returns jsonb language plpgsql security definer/);
    expect(sql).toContain("rol not in ('admin', 'logistics') or not public.has_deliveries_access()");
    expect(sql).toContain("for update");
    expect(sql).toContain("vis := public.tiendas_visibles();");
    expect(sql).toContain("lower(btrim(coalesce(d.delivery_name, ''))) = any (vis)");
    expect(sql).toContain("current_setting('rtg.juntar_ordenes', true) = OLD.id::text");
    expect(sql).toContain("A delivered order is not canceled");
    expect(sql).toContain("revoke all on function public.juntar_ordenes(uuid, uuid[]) from public, anon;");
    // La marca va DESPUÉS de las invariantes de la anulación y ANTES de la salida de admin.
    expect(sql.indexOf("A canceled order needs a reason")).toBeLessThan(sql.indexOf("rtg.juntar_ordenes', true) = OLD.id"));
    expect(sql.indexOf("rtg.juntar_ordenes', true) = OLD.id")).toBeLessThan(sql.indexOf("if r = 'admin' then return NEW; end if;"));
  });
});

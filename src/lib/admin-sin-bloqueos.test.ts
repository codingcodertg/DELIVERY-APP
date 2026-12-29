import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { adminPasaSinDatos, avisoDeLaBaseAlAdmin, leDetiene, LoQueQuedoSinPoner, MS_DE_ESPERA } from "./admin-sin-bloqueos";
import { escrituraSinFactura } from "./factura-obligatoria";
import { faltaParaAprobarLaSO } from "./formulario-nuevo-borrador";
import { listaSinContar } from "./pasos-de-bodega";
import { demoSettings } from "./demo-data";
import type { Delivery } from "./types";

const leer = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const FACTURA = { en: "Invoice #", es: "Factura #" }, PO = { en: "PO #", es: "PO #" };
const LOS_DEMAS = ["manager", "accounting", "logistics", "sales", "warehouse", "driver", null, undefined];

describe("la regla", () => {
  it("al admin no lo para un dato que falte; a los demás, sí", () => {
    expect(adminPasaSinDatos("admin")).toBe(true);
    expect(leDetiene("admin", [FACTURA])).toBe(false);
    expect(leDetiene("admin", PO)).toBe(false);
    for (const r of LOS_DEMAS) {
      expect(adminPasaSinDatos(r)).toBe(false);
      expect(leDetiene(r, [FACTURA])).toBe(true);
      expect(leDetiene(r, PO)).toBe(true);
    }
  });
  it("sin faltas no para a nadie", () => {
    for (const r of ["admin", ...LOS_DEMAS]) { expect(leDetiene(r, [])).toBe(false); expect(leDetiene(r, null)).toBe(false); }
  });
  it("con las faltas de verdad: la SO sin PO ni fecha y la de cliente sin factura", () => {
    const so = { stage: "pending", po2: null, delivery_date: null, sales_order_of: "f1" } as unknown as Delivery;
    const falta = faltaParaAprobarLaSO(so, "approved");
    expect(falta?.falta.length).toBe(2);
    const cliente = { stage: "pending", order_type: "Customer Invoice", invoice_num: null } as unknown as Delivery;
    const sinFactura = escrituraSinFactura(cliente, { stage: "delivered" }, demoSettings().order_type_rules);
    expect(sinFactura.length).toBe(1);
    for (const f of [falta, sinFactura]) { expect(leDetiene("admin", f)).toBe(false); expect(leDetiene("manager", f)).toBe(true); }
  });
});

describe("lo que quedó sin poner", () => {
  it("junta las órdenes de un bloque, no repite y se gasta al decirlo", () => {
    const q = new LoQueQuedoSinPoner();
    q.apunta("A1", [FACTURA], 1000);
    q.apunta("A1", [FACTURA, PO], 1500);
    q.apunta("A2", [], 4000);
    q.apunta("A3", [PO], 7000);
    expect(q.toma("es", 7100)).toBe("Quedó por completar — #A1: Factura #, PO # · #A3: PO #");
    expect(q.toma("es", 7200)).toBe("");
  });
  it("pasado su momento no se pega a otro aviso, ni se mezcla con lo de antes", () => {
    const q = new LoQueQuedoSinPoner();
    q.apunta("A1", [FACTURA], 0);
    expect(q.toma("en", MS_DE_ESPERA + 1)).toBe("");
    q.apunta("A1", [FACTURA], 10_000);
    q.apunta("A2", [PO], 10_001 + MS_DE_ESPERA);
    expect(q.texto("en", 10_001 + MS_DE_ESPERA)).toBe("Still to complete — #A2: PO #");
  });
  it("con muchas, dice cuántas más", () => {
    const q = new LoQueQuedoSinPoner();
    for (let i = 1; i <= 11; i++) q.apunta(`A${i}`, [PO], 1);
    expect(q.toma("es", 2)).toMatch(/#A8: PO # · y 3 más$/);
  });
});

describe("si la base aún lo rechaza (sin la 469)", () => {
  it("al admin se le dice claro; a los demás, lo de siempre", () => {
    const m = "INVOICE_REQUIRED: a Customer Invoice order needs its Invoice # outside draft";
    expect(avisoDeLaBaseAlAdmin("admin", m, "es")).toContain("469");
    expect(avisoDeLaBaseAlAdmin("admin", "SO_INVOICE: x", "es")).toContain("Factura #");
    expect(avisoDeLaBaseAlAdmin("admin", "RELEVO_ORDEN: x", "es")).toBeNull();
    for (const r of LOS_DEMAS) expect(avisoDeLaBaseAlAdmin(r, m, "es")).toBeNull();
  });
});

describe("quien la usa", () => {
  it("los dos proveedores preguntan por la regla antes de parar, con el rol efectivo", () => {
    for (const f of ["src/lib/data-provider.tsx", "src/lib/local-data-provider.tsx"]) {
      const src = leer(f);
      // Ninguna guarda de datos para sin preguntar. (Escribir en el formulario una orden que va a su propio sitio sí para.)
      expect(src, f).not.toMatch(/if \((sin(Factura|Tienda)Al\w+|choqueAlMover)\.length\)/);
      expect(src, f).not.toMatch(/if \(soSinPO\)/);
      expect(src.split("leDetiene(").length, f).toBeGreaterThan(8);
    }
    expect(leer("src/lib/data-provider.tsx")).toContain("const rol = effectiveMe?.role;");
  });
  it("anular sigue pidiendo su motivo a todos", () => {
    const src = leer("src/lib/data-provider.tsx");
    expect(src).toMatch(/faltaParaAnular\(/);
    expect(src).not.toMatch(/leDetiene\([^)]*nular/);
  });
  it("lista sin contar: no toca los pallets y lo dice en el historial", () => {
    expect(listaSinContar().extra).toEqual({});
    expect(listaSinContar().nota.es).toBe("Marcada lista sin contar pallets");
  });
  it("la 469 parte de la regla viva y solo añade la salida del admin", () => {
    const sql = leer("supabase/migrations/469_admin_sin_bloqueos.sql");
    expect(sql).toContain("if public.current_user_role() = 'admin' then return NEW; end if; -- 469");
    // Justo antes del rechazo: quien no es admin recorre exactamente lo de antes.
    expect(sql.indexOf("-- 469: al admin")).toBeLessThan(sql.indexOf("raise exception 'INVOICE_REQUIRED"));
    expect(sql.indexOf("-- 469: al admin")).toBeGreaterThan(sql.indexOf("if doc = 'invoice' then"));
    expect(sql.split("-- @ledger-below").length).toBe(2);
    expect(sql).not.toMatch(/alter\s+(role|database)/i);
  });
});

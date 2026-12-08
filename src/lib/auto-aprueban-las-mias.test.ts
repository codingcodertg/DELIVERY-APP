import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apruebaSusOrdenes, CAP_APRUEBA_SUS_ORDENES, tiendasQueVe, todasLasMiasAutoAprueban } from "./auto-aprueban-las-mias";

/** D-801: el chip de entrada de Órdenes mira las tiendas que ve quien entra, no todas las de Ajustes. */
const stores = [
  { name: "Tienda A", auto_approve: true },
  { name: "Tienda B", auto_approve: false },
  { name: "Tienda C", auto_approve: true },
];

describe("todasLasMiasAutoAprueban", () => {
  it("un vendedor de una tienda que auto-aprueba: sí, aunque otra tienda no", () => {
    expect(todasLasMiasAutoAprueban(stores, { role: "sales", store: "Tienda A", visible_stores: ["Tienda A"] })).toBe(true);
    expect(todasLasMiasAutoAprueban(stores, { role: "sales", store: "tienda a", visible_stores: null })).toBe(true);
  });
  it("si ve una que no auto-aprueba: no", () => {
    expect(todasLasMiasAutoAprueban(stores, { role: "sales", store: "Tienda B" })).toBe(false);
    expect(todasLasMiasAutoAprueban(stores, { role: "manager", store: "Tienda A", visible_stores: ["Tienda A", "Tienda B"] })).toBe(false);
  });
  it("admin, chofer, almacén o sin perfil: todas las de Ajustes, como antes", () => {
    expect(todasLasMiasAutoAprueban(stores, { role: "admin" })).toBe(false);
    expect(todasLasMiasAutoAprueban(stores, null)).toBe(false);
    expect(todasLasMiasAutoAprueban(stores.filter((s) => s.auto_approve), { role: "admin" })).toBe(true);
  });
  it("sin tiendas en Ajustes, false; una tienda del perfil que no existe en Ajustes cae a todas", () => {
    expect(todasLasMiasAutoAprueban([], { role: "sales", store: "Tienda A" })).toBe(false);
    expect(todasLasMiasAutoAprueban(stores, { role: "sales", store: "Otra" })).toBe(false);
  });
  it("tiendasQueVe: visibles, o la propia, o todas", () => {
    expect(tiendasQueVe({ role: "sales", store: "X", visible_stores: [" Tienda A ", ""] })).toEqual(["tienda a"]);
    expect(tiendasQueVe({ role: "sales", store: "Tienda B" })).toEqual(["tienda b"]);
    expect(tiendasQueVe({ role: "sales", store: "" })).toBeNull();
    expect(tiendasQueVe({ role: "warehouse", store: "Tienda B" })).toBeNull();
  });
});

describe("la pantalla", () => {
  it("Órdenes decide el chip de entrada y el chip «Pendiente» con las tiendas de quien mira", () => {
    const p = readFileSync(join(process.cwd(), "src/app/(app)/page.tsx"), "utf8").replace(/\r\n/g, "\n");
    expect(p).toContain("const autoApproveAll = todasLasMiasAutoAprueban(settings.stores, me);");
    expect(p).not.toContain("settings.stores.every((s) => s.auto_approve)");
  });
});

describe("«Sus órdenes se aprueban solas» (D-NEXT, migración 388)", () => {
  it("solo ventas con el permiso", () => {
    expect(apruebaSusOrdenes({ role: "sales", permissions: [CAP_APRUEBA_SUS_ORDENES] })).toBe(true);
    expect(apruebaSusOrdenes({ role: "sales", permissions: ["leads_private_pool"] })).toBe(false);
    expect(apruebaSusOrdenes({ role: "driver", permissions: [CAP_APRUEBA_SUS_ORDENES] })).toBe(false);
    expect(apruebaSusOrdenes(null)).toBe(false);
  });
  it("Everto en McAllen (no aprueba sola) entra en Programadas; Santa, no", () => {
    const tiendas = [{ name: "RDZ Pharr", auto_approve: true }, { name: "RDZ McAllen", auto_approve: false }];
    expect(todasLasMiasAutoAprueban(tiendas, { role: "sales", store: "RDZ McAllen", visible_stores: ["RDZ Pharr", "RDZ McAllen"], permissions: [CAP_APRUEBA_SUS_ORDENES] })).toBe(true);
    expect(todasLasMiasAutoAprueban(tiendas, { role: "sales", store: "RDZ McAllen", permissions: [] })).toBe(false);
  });
  it("la base mira el mismo permiso y solo en lo suyo", () => {
    const sql = readFileSync("supabase/migrations/388_aprueba_sus_ordenes.sql", "utf8");
    expect(sql).toContain("'" + CAP_APRUEBA_SUS_ORDENES + "' = any(coalesce(p.permissions, '{}'))");
    expect(sql).toContain("OLD.created_by is not distinct from auth.uid()");
    expect(sql).toContain("and not public.account_requires_approval(NEW.account)");
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { etapaDelFormularioNuevo } from "./etapa-del-formulario-nuevo";
import { motivosDeAprobacion, reglasDeAprobacion } from "./aprobacion-por-hora-y-cupo";
import type { UserRole } from "./types";
import { CAP_APRUEBA_SUS_ORDENES } from "./auto-aprueban-las-mias";

const tiendas = [
  { name: "RDZ Brownsville", auto_approve: true },
  { name: "RDZ Pharr", auto_approve: true },
  { name: "RDZ McAllen", auto_approve: false },
];
const vendedor = { role: "sales" as UserRole, permissions: ["leads_private_pool"] };
const base = { yo: vendedor, cuenta: "ANH CONSTRUCTION LLC", tiendas, cuentas: [], motivos: [] };

describe("Customer Invoice del formulario nuevo: misma regla que «Crear» de la ficha de siempre", () => {
  it("vendedor en tienda que aprueba sola, sin motivos: nace aprobada (era el bug: iba a PEND APPR)", () => {
    expect(etapaDelFormularioNuevo({ ...base, tienda: "RDZ Pharr" })).toBe("approved");
    expect(etapaDelFormularioNuevo({ ...base, tienda: "RDZ Brownsville" })).toBe("approved");
  });
  it("tienda que NO aprueba sola (McAllen): pendiente", () => {
    expect(etapaDelFormularioNuevo({ ...base, tienda: "RDZ McAllen" })).toBe("pending");
  });
  it("tienda vacía: pendiente", () => {
    expect(etapaDelFormularioNuevo({ ...base, tienda: "" })).toBe("pending");
  });
  it("cuenta marcada «siempre con aprobación»: pendiente aunque la tienda apruebe", () => {
    expect(etapaDelFormularioNuevo({ ...base, tienda: "RDZ Pharr", cuentas: [{ name: "ANH Construction LLC", requires_approval: true } as never] })).toBe("pending");
  });
  it("pasada la hora de corte para hoy: pendiente (caso #2302)", () => {
    const motivos = motivosDeAprobacion({ delivery_date: "2026-12-14", delivery_windows: "0830-1730", store: "RDZ Pharr" }, new Date("2026-12-14T23:16:32Z"), null, reglasDeAprobacion(null));
    expect(motivos.length).toBe(1);
    expect(etapaDelFormularioNuevo({ ...base, tienda: "RDZ Pharr", motivos })).toBe("pending");
  });
  it("después del corte pero para mañana todo el día: aprobada (casos #2299, #2305)", () => {
    const motivos = motivosDeAprobacion({ delivery_date: "2026-12-15", delivery_windows: "0830-1730", store: "RDZ Pharr" }, new Date("2026-12-15T00:11:15Z"), null, reglasDeAprobacion(null));
    expect(etapaDelFormularioNuevo({ ...base, tienda: "RDZ Pharr", motivos })).toBe("approved");
  });
  it("«Sus órdenes se aprueban solas» en tienda que no aprueba", () => {
    expect(etapaDelFormularioNuevo({ ...base, yo: { role: "sales", permissions: [CAP_APRUEBA_SUS_ORDENES] }, tienda: "RDZ McAllen" })).toBe("approved");
  });
  it("oficina (manager/accounting) aprueba; almacén con permiso de crear no", () => {
    expect(etapaDelFormularioNuevo({ ...base, yo: { role: "manager" }, tienda: "RDZ McAllen" })).toBe("approved");
    expect(etapaDelFormularioNuevo({ ...base, yo: { role: "warehouse" }, tienda: "RDZ Pharr" })).toBe("pending");
  });
  it("el formulario ya no manda la factura a pending a ciegas", () => {
    const src = readFileSync(join(process.cwd(), "src/components/FormularioNuevoBorrador.tsx"), "utf8");
    expect(src).not.toMatch(/setStage\(madre\.id, "pending"\)/);
    expect(src).toMatch(/etapaDelFormularioNuevo\(/);
  });
});

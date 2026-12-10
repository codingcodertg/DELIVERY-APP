import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canTransition, canEditFields, filterStagesFor, puedeAnular, stageLabel, stageShort, STAGES } from "@/lib/constants";
import { facturasQueAvanzan, materialCompleto, PEND_MAT, porQueNoSeProgramaSinMaterial, etapaDeLaFacturaAlGuardar } from "@/lib/pendiente-de-material";
import { ETAPAS_SIN_CUPO } from "@/lib/cupo-del-dia";
import { ETAPAS_FUERA_DE_RUTA } from "@/lib/rutas-del-dia";
import { ETAPAS_SIN_FACTURA } from "@/lib/factura-obligatoria";
import { ETAPAS_QUE_REPROGRAMA_VENTAS } from "@/lib/reprogramar-orden";
import { ETAPAS_QUE_SE_PIDEN } from "@/lib/solicitud-de-asignacion";
import { awaitingDriver } from "@/lib/utils";
import type { Delivery, Stage } from "@/lib/types";

const raiz = join(__dirname, "..", "..");
const lee = (p: string) => readFileSync(join(raiz, p), "utf8").replace(/\r\n/g, "\n");
type P = Pick<Delivery, "id" | "stage"> & { sales_order_of?: string | null; sales_order_tab?: number | null };
const f = (stage: Stage): P => ({ id: "F", stage });
const so = (n: number, stage: Stage): P => ({ id: "S" + n, stage, sales_order_of: "F", sales_order_tab: n });

describe("Pending Material (392): nombres", () => {
  it("existe como etapa, con PEND MAT y PEND APPR para no confundirlas", () => {
    expect(STAGES.map((s) => s.key)).toContain("pending_material");
    expect(stageLabel("pending_material", "en")).toBe("Pending Material");
    expect(stageLabel("pending", "en")).toBe("Pending Approval");
    expect(stageShort("pending_material", "en")).toBe("PEND MAT");
    expect(stageShort("pending", "en")).toBe("PEND APPR");
    expect(stageLabel("pending_material", "es")).toBe("Pendiente de material");
    expect(stageLabel("pending", "es")).toBe("Pendiente de aprobación");
    expect(stageShort("approved", "en")).toBe("Programmed");
    // Distinto color que Pending Approval.
    const color = (k: string) => STAGES.find((s) => s.key === k)!.color;
    expect(color("pending_material")).not.toBe(color("pending"));
  });
  it("sale en las pastillas de ventas, gerente y office; no en las de almacén ni chofer", () => {
    for (const r of ["sales", "manager", "accounting", "admin", "logistics"] as const) expect([r, filterStagesFor(r).includes(PEND_MAT)]).toEqual([r, true]);
    for (const r of ["warehouse", "driver"] as const) expect([r, filterStagesFor(r).includes(PEND_MAT)]).toEqual([r, false]);
  });
});

describe("Pending Material: al guardar y sus saltos", () => {
  it("con SO la factura entra en Pending Material, con o sin Invoice #; sin SO, como antes", () => {
    expect(etapaDeLaFacturaAlGuardar(true, "draft")).toBe("pending_material");
    expect(etapaDeLaFacturaAlGuardar(true, "pending")).toBe("pending_material");
    expect(etapaDeLaFacturaAlGuardar(false, "pending")).toBe("pending");
  });
  it("de borrador a Pending Material; de ahí solo se anula (a Programmed pasa sola)", () => {
    expect(canTransition("draft", "pending_material")).toBe(true);
    expect(canTransition("pending_material", "canceled")).toBe(true);
    for (const s of ["approved", "pending", "fulfilling", "ready", "picked_up", "delivered", "draft"] as Stage[]) expect([s, canTransition("pending_material", s)]).toEqual([s, false]);
  });
  it("quien crea la edita y la anula, como un borrador; almacén no", () => {
    expect(canEditFields("sales", PEND_MAT)).toBe(true);
    expect(canEditFields("warehouse", PEND_MAT)).toBe(false);
    expect(puedeAnular("sales", PEND_MAT, true)).toBe(true);
    expect(puedeAnular("warehouse", PEND_MAT)).toBe(false);
  });
});

describe("Pending Material: no se programa antes del material", () => {
  it("ni fecha, ni chofer, ni ruta; quitarlos pasa", () => {
    const o = { stage: PEND_MAT };
    expect(porQueNoSeProgramaSinMaterial(o, { delivery_date: "2026-12-12" })).not.toBeNull();
    expect(porQueNoSeProgramaSinMaterial(o, { assigned_driver: "Juan" })).not.toBeNull();
    expect(porQueNoSeProgramaSinMaterial(o, { plan_rank: 3 })).not.toBeNull();
    expect(porQueNoSeProgramaSinMaterial(o, { delivery_date: null, assigned_driver: null })).toBeNull();
    expect(porQueNoSeProgramaSinMaterial(o, { delivery_notes: "x" })).toBeNull();
    expect(porQueNoSeProgramaSinMaterial({ stage: "approved" }, { delivery_date: "2026-12-12" })).toBeNull();
  });
  it("fuera del cupo, de la ruta, de reprogramar y de pedir chofer; no espera chofer", () => {
    expect((ETAPAS_SIN_CUPO as readonly string[]).includes(PEND_MAT)).toBe(true);
    expect(ETAPAS_FUERA_DE_RUTA.has(PEND_MAT)).toBe(true);
    expect(ETAPAS_SIN_FACTURA.has(PEND_MAT)).toBe(true);
    expect(ETAPAS_QUE_REPROGRAMA_VENTAS.includes(PEND_MAT)).toBe(false);
    expect(ETAPAS_QUE_SE_PIDEN.includes(PEND_MAT)).toBe(false);
    expect(awaitingDriver({ stage: PEND_MAT })).toBe(false);
  });
});

describe("Pending Material: pasa sola a Programmed al llegar el material", () => {
  it("cuando todas las SO vivas están entregadas (al menos una)", () => {
    expect(materialCompleto(f(PEND_MAT), [f(PEND_MAT), so(1, "delivered"), so(2, "picked_up")])).toBe(false);
    expect(materialCompleto(f(PEND_MAT), [f(PEND_MAT), so(1, "delivered"), so(2, "canceled")])).toBe(true);
    expect(materialCompleto(f(PEND_MAT), [f(PEND_MAT), so(1, "canceled")])).toBe(false);
    expect(materialCompleto(f("approved"), [f("approved"), so(1, "delivered")])).toBe(false);
  });
  it("el demo avanza la factura de la SO que se movió", () => {
    const todas = [f(PEND_MAT), so(1, "delivered"), so(2, "delivered")];
    expect(facturasQueAvanzan(todas, todas[2])).toEqual(["F"]);
    expect(facturasQueAvanzan(todas, f(PEND_MAT))).toEqual([]);
  });
});

describe("Pending Material: el formulario y la base", () => {
  it("el formulario pone la factura en Pending Material, ya no la deja en borrador", () => {
    const form = lee("src/components/FormularioNuevoBorrador.tsx");
    expect(form).toContain("await setStage(madre.id, PEND_MAT)");
    expect(form).not.toContain("waits as a draft until they arrive");
  });
  it("la 392 copia la guardia viva y solo agrega lineas marcadas", () => {
    const m = lee("supabase/migrations/392_pendiente_de_material.sql");
    expect(m).toContain("current_setting('rtg.pend_mat', true) = OLD.id::text then -- 392");
    expect(m).toContain("public.tiene_rol_adjunto('warehouse') -- 389");
    expect(m).toContain("auto := true; -- 388");
    expect(m).toContain("create trigger deliveries_guard_pendiente_material");
    expect(m).toContain("create trigger deliveries_zz_avanza_por_material");
    expect(m).toContain("for update;");
    expect(m).toContain("if NEW.stage = 'pending_material' then return NEW; end if; -- 392");
  });
  it("seguridad: entrar en PEND MAT exige ser el dueño (o gerente/office) y tener SO; ventas y chofer, solo SU orden", () => {
    const m = lee("supabase/migrations/392_pendiente_de_material.sql");
    expect(m).toContain("or (old_stage = 'draft' and new_stage = 'pending_material' and (r in ('manager','accounting') or OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid()) and exists (select 1 from public.deliveries s where s.sales_order_of = OLD.id)) -- 392");
    expect(m).toContain("or (r in ('sales','driver') and old_stage = 'pending_material' and new_stage = 'canceled' and (OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid())) -- 392");
    expect(m).toContain("if r in ('sales','driver') and old_stage = 'pending_material' and (OLD.created_by = auth.uid() or OLD.assigned_sales_rep = auth.uid()) then return NEW; end if; -- 392");
    expect(puedeAnular("sales", PEND_MAT, false)).toBe(false);
    expect(puedeAnular("sales", PEND_MAT, true)).toBe(true);
  });
  it("seguridad: ligar una SO es del dueño de la factura (o admin/logística), solo en borrador o PEND MAT; luego no se cambia", () => {
    const m = lee("supabase/migrations/392_pendiente_de_material.sql");
    expect(m).toContain("raise exception 'SO_LINK: only admin or logistics can change the invoice a sales order belongs to'");
    expect(m).toContain("if not found or madre.stage not in ('draft', 'pending_material')");
    expect(m).toContain("or not (madre.created_by = auth.uid() or madre.assigned_sales_rep = auth.uid()) then");
    expect(m).toContain("plan_rank, sales_order_of on public.deliveries");
  });
  it("seguridad: al llegar el material re-evalúa la aprobación (PEND APPR si hace falta) y solo cuenta SO del mismo dueño", () => {
    const m = lee("supabase/migrations/392_pendiente_de_material.sql");
    expect(m).toContain("destino := case when public.store_auto_approves(f.store) and not public.account_requires_approval(f.account)");
    expect(m).toContain("then 'approved' else 'pending' end;");
    expect(m).toContain("and s.created_by is not distinct from f.created_by;");
    expect(m).toContain("old_stage = 'pending_material' and new_stage in ('approved','pending') -- 392");
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FAULT_TYPES, KIND_FALTA_DE_VENTAS, motivoResponsableInvalido, calculaKpis, detalleDeFalta, esTipoDeFalta, periodoAnterior, puedeReportarFalta, puedeVerFaltas,
  rangoPorDefecto, rangoValido, responsableDeLaOrden, textoDeTendencia, type Falta, type OrdenParaKpi,
} from "./faltas-de-ventas";
import { accionesDeLaFicha, type EntradaDeAcciones } from "./acciones-de-la-ficha";
import { KINDS } from "./recruiting/historial";

const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");

const falta = (at: string, id: string, tipo: Falta["fault_type"] = "duplicate_order", store = "Pharr"): Falta => ({
  id: at + id + tipo, at, fault_type: tipo, delivery_id: null, order_label: "1", order_date: null, customer: null, store,
  salesperson_id: id, salesperson_name: id.toUpperCase(), reporter_name: null, note: null,
});
const orden = (created_at: string, rep: string | null, creador: string | null = null, store = "Pharr", is_training = false): OrdenParaKpi =>
  ({ created_at, store, assigned_sales_rep: rep, created_by: creador, is_training });

describe("faltas de ventas: la cuenta de los KPIs", () => {
  const R = { desde: "2026-11-01", hasta: "2026-11-30" };

  it("cuenta por tipo, total, órdenes y faltas por 100", () => {
    const filas = calculaKpis({
      ...R,
      faltas: [falta("2026-11-05T18:00:00Z", "ana"), falta("2026-11-06T18:00:00Z", "ana", "wrong_address"), falta("2026-11-07T18:00:00Z", "ana", "wrong_address")],
      ordenes: Array.from({ length: 40 }, (_, i) => orden(`2026-11-${String((i % 28) + 1).padStart(2, "0")}T18:00:00Z`, "ana")),
    });
    expect(filas).toHaveLength(1);
    const f = filas[0];
    expect(f.porTipo.duplicate_order).toBe(1);
    expect(f.porTipo.wrong_address).toBe(2);
    expect(f.total).toBe(3);
    expect(f.ordenes).toBe(40);
    expect(f.por100).toBe(7.5);
  });

  it("sin órdenes, «por 100» es null (no NaN ni Infinity)", () => {
    const [f] = calculaKpis({ ...R, faltas: [falta("2026-11-05T18:00:00Z", "ana")], ordenes: [] });
    expect(f.por100).toBeNull();
  });

  it("la misma regla de responsable para faltas y órdenes: asignado, si no el creador", () => {
    expect(responsableDeLaOrden({ assigned_sales_rep: "rep", created_by: "yo" })).toBe("rep");
    expect(responsableDeLaOrden({ assigned_sales_rep: null, created_by: "yo" })).toBe("yo");
    expect(responsableDeLaOrden({})).toBeNull();
    const [f] = calculaKpis({ ...R, faltas: [], ordenes: [orden("2026-11-10T18:00:00Z", null, "yo"), orden("2026-11-10T18:00:00Z", "yo", "otro")] });
    expect(f.personaId).toBe("yo");
    expect(f.ordenes).toBe(2);
  });

  it("las órdenes de entrenamiento no cuentan, ni las de fuera del rango", () => {
    const filas = calculaKpis({ ...R, faltas: [], ordenes: [orden("2026-11-10T18:00:00Z", "ana", null, "Pharr", true), orden("2026-10-10T18:00:00Z", "ana")] });
    expect(filas).toEqual([]);
  });

  it("el día es el de Brownsville: las 03:00 UTC del 1 dic aún son 30 nov", () => {
    const [f] = calculaKpis({ ...R, faltas: [falta("2026-12-01T03:00:00Z", "ana")], ordenes: [] });
    expect(f.total).toBe(1);
    expect(calculaKpis({ ...R, faltas: [falta("2026-11-01T04:00:00Z", "ana")], ordenes: [] })[0].total).toBe(0);
  });

  it("tendencia contra el periodo anterior de la misma longitud", () => {
    expect(periodoAnterior("2026-11-01", "2026-11-30")).toEqual({ desde: "2026-10-02", hasta: "2026-10-31" });
    const [f] = calculaKpis({ ...R, faltas: [falta("2026-11-05T18:00:00Z", "ana"), falta("2026-11-06T18:00:00Z", "ana"), falta("2026-11-07T18:00:00Z", "ana"), falta("2026-10-15T18:00:00Z", "ana"), falta("2026-10-16T18:00:00Z", "ana")], ordenes: [] });
    expect(f.totalAnterior).toBe(2);
    expect(f.diferencia).toBe(1);
    expect(f.cambioPct).toBe(50);
    expect(textoDeTendencia(f)).toBe("▲ 1 (+50%)");
  });

  it("antes en 0 no es porcentaje: «nuevo»; quien solo tuvo faltas antes también sale (bajó)", () => {
    const filas = calculaKpis({ ...R, faltas: [falta("2026-11-05T18:00:00Z", "ana"), falta("2026-10-20T18:00:00Z", "beto")], ordenes: [] });
    const ana = filas.find((f) => f.personaId === "ana")!, beto = filas.find((f) => f.personaId === "beto")!;
    expect(ana.cambioPct).toBeNull();
    expect(textoDeTendencia(ana, "es")).toBe("▲ 1 (nuevo)");
    expect(beto.total).toBe(0);
    expect(textoDeTendencia(beto)).toBe("▼ 1 (−100%)");
    expect(textoDeTendencia({ diferencia: 0, cambioPct: 0, totalAnterior: 3 })).toBe("= 0");
  });

  it("el filtro de tienda usa la tienda de la orden en las dos partes", () => {
    const filas = calculaKpis({
      ...R, tienda: "Pharr",
      faltas: [falta("2026-11-05T18:00:00Z", "ana", "duplicate_order", "Pharr"), falta("2026-11-05T18:00:00Z", "ana", "wrong_phone", "Edinburg")],
      ordenes: [orden("2026-11-05T18:00:00Z", "ana", null, "Pharr"), orden("2026-11-05T18:00:00Z", "ana", null, "Edinburg")],
    });
    expect(filas[0].total).toBe(1);
    expect(filas[0].ordenes).toBe(1);
    expect(filas[0].por100).toBe(100);
  });

  it("ordena por más faltas", () => {
    const filas = calculaKpis({ ...R, faltas: [falta("2026-11-05T18:00:00Z", "a"), falta("2026-11-05T18:00:00Z", "b"), falta("2026-11-06T18:00:00Z", "b")], ordenes: [] });
    expect(filas.map((f) => f.personaId)).toEqual(["b", "a"]);
  });

  it("rangos: por defecto 30 días con hoy; máximo 366", () => {
    expect(rangoPorDefecto(new Date("2026-12-01T18:00:00Z"))).toEqual({ desde: "2026-11-02", hasta: "2026-12-01" });
    expect(rangoValido("2026-11-01", "2026-11-30")).toBe(true);
    expect(rangoValido("2026-11-30", "2026-11-01")).toBe(false);
    expect(rangoValido("2025-01-01", "2026-11-30")).toBe(false);
    expect(rangoValido("x", "2026-11-30")).toBe(false);
  });
});

describe("faltas de ventas: los tipos se extienden en un solo sitio", () => {
  it("los ocho tipos pedidos, con id único y las dos etiquetas", () => {
    expect(FAULT_TYPES.map((f) => f.id)).toEqual([
      "duplicate_order", "wrong_address", "not_rescheduling", "bad_delivery", "wrong_phone", "wrong_material", "last_minute_change", "cancellation",
    ]);
    for (const f of FAULT_TYPES) { expect(f.en).toBeTruthy(); expect(f.es).toBeTruthy(); }
    expect(esTipoDeFalta("wrong_address")).toBe(true);
    expect(esTipoDeFalta("otra")).toBe(false);
    expect(detalleDeFalta({ fault_type: "duplicate_order", order_label: "123", order_date: "2026-11-30", customer: "ACME" })).toBe("Duplicate order · #123 · 2026-11-30 · ACME");
  });
});

describe("faltas de ventas: a quién se le puede cargar (servidor)", () => {
  const orden = { assigned_sales_rep: "rep", created_by: "creador" };
  const p = (id: string, role: string | null, left_at: string | null = null) => ({ id, role, left_at });
  const v = (c: ReturnType<typeof p> | null, reportaId = "yo") => motivoResponsableInvalido({ candidato: c, orden, reportaId });
  it("el asignado o el creador de la orden, aunque ya no esté activo", () => {
    expect(v(p("rep", "sales"))).toBeNull();
    expect(v(p("creador", "warehouse", "2026-11-01"))).toBeNull();
  });
  it("otro perfil: activo y de ventas, gerente u oficina", () => {
    for (const r of ["sales", "manager", "accounting"]) expect(v(p("x", r)), r).toBeNull();
    for (const r of ["driver", "warehouse", "logistics", null]) expect(v(p("x", r)), String(r)).not.toBeNull();
    expect(v(p("x", "sales", "2026-11-01"))).toMatch(/no longer active/);
  });
  it("nunca un admin, ni quien reporta, ni un id que no existe", () => {
    expect(v(p("x", "admin"))).toMatch(/admin/);
    expect(v(p("rep", "admin"))).toMatch(/admin/);
    expect(v(p("yo", "sales"))).toMatch(/yourself/);
    expect(v(p("rep", "sales"), "rep")).toMatch(/yourself/);
    expect(v(null)).toMatch(/does not exist/);
  });
  it("la acción lo usa antes de escribir", () => {
    const src = leer("src/app/(app)/faltas-de-ventas-actions.ts");
    expect(src.indexOf("motivoResponsableInvalido({")).toBeGreaterThan(-1);
    expect(src.indexOf("motivoResponsableInvalido({")).toBeLessThan(src.indexOf('from("hr_history").insert'));
  });
});

describe("faltas de ventas: permisos", () => {
  it("reportan admin y gerente; no logística, chofer, ventas, almacén ni oficina", () => {
    for (const r of ["admin", "manager"]) expect(puedeReportarFalta({ role: r }), r).toBe(true);
    for (const r of ["logistics", "driver", "sales", "warehouse", "accounting", "store_manager", "", null]) expect(puedeReportarFalta({ role: r }), String(r)).toBe(false);
    expect(puedeReportarFalta(null)).toBe(false);
  });
  it("las VE solo el admin", () => {
    expect(puedeVerFaltas({ role: "admin" })).toBe(true);
    for (const r of ["manager", "logistics", "sales", "driver", "warehouse", "accounting", null]) expect(puedeVerFaltas({ role: r }), String(r)).toBe(false);
  });

  const entrada = (role: string, reportaFalta?: boolean): EntradaDeAcciones => ({
    yo: { id: "yo", role: role as EntradaDeAcciones["yo"]["role"], full_name: "Yo", permissions: null },
    pedido: { stage: "approved", created_by: "otro", assigned_sales_rep: null, assigned_driver: null, store: "Pharr" },
    edicion: "nada", etapaDeEnvio: "pending", puedeRecibirla: false, deshaceAqui: false, borraAqui: false, ocupado: false,
    salidaEn: null, llegadaEn: null, reportaFalta,
    abierto: { anular: false, rechazar: false, recoger: false, dejar: false, pod: false, motivoDeSalto: false, reentrega: false },
  });
  it("«⚠ Reportar» sale en el menú de la ficha solo si la ficha lo pide (y la ficha lo pide con puedeReportarFalta)", () => {
    const ids = (e: EntradaDeAcciones) => accionesDeLaFicha(e).menu.map((a) => a.id);
    expect(ids(entrada("manager", true))).toContain("reportar_falta");
    expect(ids(entrada("manager"))).not.toContain("reportar_falta");
    expect(ids(entrada("sales", puedeReportarFalta({ role: "sales" })))).not.toContain("reportar_falta");
    expect(ids(entrada("driver", puedeReportarFalta({ role: "driver" })))).not.toContain("reportar_falta");
    const ficha = leer("src/components/OrderModal.tsx");
    expect(ficha).toContain("reportaFalta={!teaching && puedeReportarFalta(me)}");
    expect(ficha).toContain("reportar_falta: onReportarFalta,");
  });

  it("el servidor comprueba antes de usar la llave de servicio, y no avisa a nadie", () => {
    const src = leer("src/app/(app)/faltas-de-ventas-actions.ts");
    const reportar = src.slice(src.indexOf("export async function reportSalesFault"), src.indexOf("function aFalta"));
    expect(reportar.indexOf("puedeReportarFalta(yo)")).toBeGreaterThan(-1);
    expect(reportar.indexOf("puedeReportarFalta(yo)")).toBeLessThan(reportar.indexOf("createAdminClient()"));
    const kpis = src.slice(src.indexOf("export async function salesKpis"));
    expect(kpis.indexOf("puedeVerFaltas(yo)")).toBeGreaterThan(-1);
    expect(kpis.indexOf("puedeVerFaltas(yo)")).toBeLessThan(kpis.indexOf("createAdminClient()"));
    // Nada que el vendedor pueda ver: ni notificación, ni evento en la orden.
    expect(src).not.toMatch(/notification|pushNotif|sendPush|notify/i);
    // order_events solo se LEE (la «Dirección incorrecta» del chofer, 2026-12-14): nunca se escribe desde aquí.
    const usos = src.match(/from\("order_events"\)\s*\.\w+/g) ?? [];
    expect(usos.every((u) => u.endsWith(".select"))).toBe(true);
  });

  it("la 365: el tipo en el check, solo el admin lee (restrictiva) y nadie más inserta faltas", () => {
    const sql = leer("supabase/migrations/365_faltas_de_ventas_en_expediente.sql");
    expect((KINDS as readonly string[]).includes(KIND_FALTA_DE_VENTAS)).toBe(true);
    expect(sql).toMatch(/create policy hr_history_sales_fault_read on recruiting\.hr_history\s+as restrictive for select\s+using \(kind <> 'employee_sales_fault' or \(select public\.is_admin\(\)\)\)/);
    expect(sql).toMatch(/create policy hr_history_sales_fault_insert on recruiting\.hr_history\s+as restrictive for insert\s+with check \(kind <> 'employee_sales_fault' or \(select public\.is_admin\(\)\)\)/);
    expect(sql).not.toMatch(/drop policy if exists hr_history_read\b/);
    expect(sql).not.toMatch(/for (update|delete|all)\b/i);
    expect(sql).not.toMatch(/^\s*(begin|commit)\s*;/im);
  });
});

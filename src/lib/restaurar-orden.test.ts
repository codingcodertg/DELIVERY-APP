import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { demoSettings } from "./demo-data";
import { accionesDeLaFicha } from "./acciones-de-la-ficha";
import {
  avisosDeRestaurar, escrituraDeRestaurar, esMotivoIntocable, etapaAntesDeAnular, filtroDeLaFamilia, notaDeRestaurar,
  planDeRestaurar, puedeRestaurar, type Familiar, type PlanDeRestaurar,
} from "./restaurar-orden";
import type { Delivery, Profile, Stage } from "./types";

const HOY = "2026-12-21";
const AJUSTES = demoSettings();
const orden = (x: Partial<Delivery> = {}): Delivery => ({
  id: "o", order_no: 10, order_code: "FZ10", order_suffix: null, stage: "canceled", redelivery_of: null, approved_at: "2026-12-20T10:00:00Z",
  invoice_num: "INV-1", order_type: "Customer Invoice", store: "Mission", pickup_name: "Mission", pickup_address: "1 A St", delivery_address: "2 B St",
  delivery_date: "2026-12-22", canceled_reason: "other", canceled_reason_note: "se equivocó", assigned_driver: "Chofer", created_by: "v", assigned_sales_rep: null, ...x,
} as unknown as Delivery);
const fam = (x: Partial<Familiar>): Familiar => ({ id: "f", order_no: 11, order_code: "FZ11", order_suffix: null, stage: "approved", redelivery_of: null, ...x });
const ev = (...ks: string[]) => ks.map((kind, i) => ({ kind, created_at: new Date(Date.UTC(2026, 11, 20, i)).toISOString() }));
const plan = (o: Delivery, familia: Familiar[] = [], eventos = ev("created")) =>
  planDeRestaurar({ orden: o, familia: [o, ...familia], eventos, reglas: AJUSTES.order_type_rules, tiendas: AJUSTES.stores, hoy: HOY });
const destino = (p: PlanDeRestaurar) => (p.ok ? p.destino : `BLOQUEO: ${p.bloqueo.en}`);

describe("quién", () => {
  it("solo admin, y solo una anulada", () => {
    expect(puedeRestaurar("admin", "canceled")).toBe(true);
    for (const r of ["manager", "accounting", "logistics", "sales", "warehouse", "driver", null]) expect(puedeRestaurar(r, "canceled")).toBe(false);
    for (const s of ["approved", "delivered", "draft"]) expect(puedeRestaurar("admin", s)).toBe(false);
  });
  it("la ficha la ofrece como botón principal al admin en una anulada, y a nadie más", () => {
    const e = (role: string, stage: Stage) => accionesDeLaFicha({
      yo: { id: "x", role, full_name: "X", permissions: null } as unknown as Profile, pedido: orden({ stage }), edicion: "nada", etapaDeEnvio: "pending",
      puedeRecibirla: false, deshaceAqui: false, borraAqui: false, ocupado: false, salidaEn: null, llegadaEn: null,
      abierto: { anular: false, rechazar: false, recoger: false, dejar: false, pod: false, motivoDeSalto: false, reentrega: false },
    });
    expect(e("admin", "canceled").principal?.id).toBe("restaurar");
    for (const [r, s] of [["manager", "canceled"], ["sales", "canceled"], ["admin", "approved"]] as [string, Stage][]) {
      const a = e(r, s);
      expect([a.principal, ...a.menu].map((x) => x?.id)).not.toContain("restaurar");
    }
  });
});

describe("a dónde vuelve", () => {
  it("con aprobación, Programada; sin ella, Pendiente", () => {
    expect(destino(plan(orden()))).toBe("approved");
    expect(destino(plan(orden({ approved_at: null })))).toBe("pending");
  });
  it("un borrador vuelve a borrador y una rechazada a rechazada; lo ya empezado, a Programada", () => {
    expect(destino(plan(orden({ approved_at: null }), [], ev("created", "draft", "canceled")))).toBe("draft");
    expect(destino(plan(orden(), [], ev("approved", "rejected", "canceled")))).toBe("rejected");
    expect(destino(plan(orden(), [], ev("approved", "pending", "canceled")))).toBe("pending");
    for (const k of ["approved", "fulfilling", "ready", "picked_up", "delivered"]) expect(destino(plan(orden(), [], ev("approved", k, "canceled")))).toBe("approved");
  });
  it("sin historial y sin factura era un borrador", () => {
    expect(destino(plan(orden({ approved_at: null, invoice_num: null })))).toBe("draft");
  });
  it("sin tienda: si ya había salido vuelve, y se avisa; sin historial era un borrador", () => {
    const sin = { store: "", pickup_name: "", pickup_address: "" };
    const p = plan(orden(sin));
    expect(destino(p)).toBe("approved");
    expect(p.ok && p.avisos.some((a) => a.en.includes("Store (Sold From)") && a.es.includes("Tienda (Vendido Desde)"))).toBe(true);
    expect(destino(plan(orden({ ...sin, approved_at: null })))).toBe("draft");
  });
  it("sin factura o yendo a su propio sitio vuelve igual, y se avisa (D-NEXT: al admin no lo para un dato que falte)", () => {
    const f = plan(orden({ invoice_num: null }));
    expect(destino(f)).toBe("approved");
    expect(f.ok && f.avisos.some((a) => a.en.includes("Invoice #") && a.es.includes("Factura #"))).toBe(true);
    const s = plan(orden({ delivery_address: "1 A St" }));
    expect(destino(s)).toBe("approved");
    expect(s.ok && s.avisos.some((a) => a.es.includes("mismo sitio"))).toBe(true);
  });
  it("lee el último evento de etapa, no el orden de la lista ni las notas", () => {
    expect(etapaAntesDeAnular(ev("draft", "pending", "note", "canceled").reverse())).toBe("pending");
    expect(etapaAntesDeAnular(ev("created", "note"))).toBeNull();
  });
  it("pide fecha solo si ya pasó", () => {
    const f = (delivery_date: string | null) => { const p = plan(orden({ delivery_date })); return p.ok && p.pideFecha; };
    expect(f("2026-12-20")).toBe(true);
    expect(f(HOY)).toBe(false);
    expect(f(null)).toBe(false);
  });
});

describe("órdenes ligadas", () => {
  it("la juntada con otra no vuelve", () => {
    for (const n of ["Joined into #9 — same invoice #1", "Juntada en #9 — misma factura #1", "Merged into #9"]) expect(plan(orden({ canceled_reason_note: n })).ok).toBe(false);
  });
  it("relevo: primero el paso anterior; con el siguiente anulado, avisa; si el siguiente ya salió, no", () => {
    const paso = (id: string, relay_step: number, stage: Stage) => fam({ id, order_no: 10, order_code: "FZ10", relay_step, order_suffix: relay_step === 1 ? "a" : "b", stage });
    const b = orden({ relay_step: 2, order_suffix: "b" }), a = orden({ relay_step: 1, order_suffix: "a" });
    expect(plan(b, [paso("a", 1, "canceled")]).ok).toBe(false);
    expect(plan(b, []).ok).toBe(false);
    expect(plan(b, [paso("a", 1, "approved")]).ok).toBe(true);
    const p = plan(a, [paso("b", 2, "canceled")]);
    expect(p.ok && p.avisos.length).toBe(1);
    expect(plan(a, [paso("b", 2, "picked_up")]).ok).toBe(false);
  });
  it("una carga de una partida vuelve, con aviso si quedan otras vivas", () => {
    const p = plan(orden({ order_suffix: "b" }), [fam({ order_no: 10, order_suffix: "a" })]);
    expect(p.ok && p.avisos.length).toBe(1);
  });
  it("la orden de venta necesita su factura viva y esperando material", () => {
    const so = orden({ sales_order_of: "f" });
    expect(plan(so, [fam({ stage: "canceled" })]).ok).toBe(false);
    expect(plan(so, []).ok).toBe(false);
    expect(plan(so, [fam({ stage: "approved" })]).ok).toBe(false);
    expect(plan(so, [fam({ stage: "pending_material" })]).ok).toBe(true);
  });
  it("la factura vuelve a Pendiente de material mientras el suyo no llegue, y con todo anulado se puede empezar por ella", () => {
    const so = (stage: Stage) => [fam({ sales_order_of: "o", stage })];
    expect(destino(plan(orden(), so("ready")))).toBe("pending_material");
    expect(destino(plan(orden(), so("delivered")))).toBe("approved");
    const p = plan(orden(), so("canceled"));
    expect(p.ok && p.destino === "pending_material" && p.avisos.length > 0).toBe(true);
  });
  it("regreso y reentrega: la original viva y sin otra igual abierta", () => {
    expect(plan(orden({ return_of: "f" }), [fam({ stage: "canceled" })]).ok).toBe(false);
    expect(plan(orden({ return_of: "f" }), [fam({}), fam({ id: "g", return_of: "f" })]).ok).toBe(false);
    expect(plan(orden({ return_of: "f" }), [fam({})]).ok).toBe(true);
    expect(plan(orden({ redelivery_of: "f" }), [fam({ stage: "delivered" }), fam({ id: "g", redelivery_of: "f" })]).ok).toBe(false);
    expect(plan(orden({ redelivery_of: "f" }), [fam({ stage: "delivered" })]).ok).toBe(true);
  });
  it("el filtro de la familia trae madres, hijas y hermanas", () => {
    expect(filtroDeLaFamilia(fam({ id: "o", order_no: 10, return_of: "r", redelivery_of: "d", sales_order_of: "s" })))
      .toBe("order_no.eq.10,sales_order_of.eq.o,id.eq.s,id.eq.r,return_of.eq.r,id.eq.d,redelivery_of.eq.d");
  });
});

describe("lo que se escribe y a quién se avisa", () => {
  const ok = (p: PlanDeRestaurar) => { if (!p.ok) throw new Error("bloqueado"); return p; };
  it("vuelve sin chofer ni ruta, conserva la aprobación y la fecha, o pone la nueva", () => {
    const p = ok(plan(orden()));
    const w = escrituraDeRestaurar(orden(), p, null, "yo", "ahora");
    expect(w).toMatchObject({ stage: "approved", assigned_driver: null, route_seq: null, pickup_seq: null, load_no: null });
    for (const k of ["delivery_date", "approved_at", "approved_by"]) expect(w).not.toHaveProperty(k);
    expect(escrituraDeRestaurar(orden(), p, "2026-12-23", "yo", "ahora").delivery_date).toBe("2026-12-23");
    expect(notaDeRestaurar(p, orden(), "2026-12-23")).toContain("new date 2026-12-23 (was 2026-12-22)");
  });
  it("en Pendiente de material va sin fecha (lo exige la 392)", () => {
    const p = ok(plan(orden(), [fam({ sales_order_of: "o" })]));
    expect(escrituraDeRestaurar(orden(), p, null, "yo", "ahora").delivery_date).toBeNull();
  });
  it("Programada avisa al almacén; Pendiente, a quien aprueba; siempre al vendedor; nunca a quien la restauró", () => {
    const us = [["w", "warehouse"], ["m", "manager"], ["c", "accounting"], ["v", "sales"], ["yo", "warehouse"]].map(([id, role]) => ({ id, role })) as unknown as Profile[];
    expect(avisosDeRestaurar(orden(), "approved", us, "yo").map((s) => s.user_id)).toEqual(["w", "v"]);
    expect(avisosDeRestaurar(orden(), "pending", us, "yo").map((s) => s.user_id)).toEqual(["m", "c", "v"]);
    expect(avisosDeRestaurar(orden(), "draft", us, "v")).toEqual([]);
  });
  it("sin la 434, el error de la 122 se reconoce y se reintenta sin los campos de la anulación", () => {
    expect(esMotivoIntocable("A cancellation reason is history: it cannot be rewritten")).toBe(true);
    expect(esMotivoIntocable("RELEVO_FECHA: x")).toBe(false);
    const prov = readFileSync("src/lib/data-provider.tsx", "utf8");
    expect(prov).toContain('.eq("id", id).eq("stage", "canceled").select("id")');
    expect(prov).toContain("esMotivoIntocable(res.error.message)");
  });
});

describe("la 434", () => {
  const sql = readFileSync("supabase/migrations/434_restaurar_orden_vacia_la_anulacion.sql", "utf8");
  it("abre la excepción solo al admin que saca la orden de anulada y vacía los cuatro campos", () => {
    const i = sql.indexOf("and not (r = 'admin' and old_stage = 'canceled'");
    expect(i).toBeGreaterThan(0);
    const trozo = sql.slice(i, i + 600);
    for (const c of ["canceled_reason is null", "canceled_reason_note is null", "canceled_by is null", "canceled_at is null"]) expect(trozo).toContain(`NEW.${c}`);
  });
});

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { columnasDe, decideAviso, kindsQuePuedenSonar, SEMILLA_DE_AVISOS, sqlDeLaSemilla, type RenglonDeAviso } from "@/lib/avisos-config";
import { KINDS_CON_PUSH, suenaEnElTelefono } from "@/lib/push-de-avisos";

const MIGRACION = readFileSync(join(process.cwd(), "supabase/migrations/387_notification_center.sql"), "utf8");

describe("Notification Center: la semilla es lo que el código manda hoy", () => {
  it("cada celda controlable: campana encendida y push = lo que ya suena (KINDS_CON_PUSH)", () => {
    for (const r of SEMILLA_DE_AVISOS.filter((x) => x.controlable)) {
      for (const cel of r.celdas) {
        expect(cel.kinds.length, `fila ${r.fila} ${cel.columna}`).toBeGreaterThan(0);
        expect(cel.campana, `fila ${r.fila} ${cel.columna}`).toBe(true);
        for (const k of cel.kinds) expect(cel.push, `fila ${r.fila} ${cel.columna} ${k}`).toBe(suenaEnElTelefono(k));
      }
    }
  });

  it("un kind vive en un solo renglón", () => {
    const visto = new Map<string, number>();
    for (const r of SEMILLA_DE_AVISOS) for (const cel of r.celdas) for (const k of cel.kinds) {
      if (visto.has(k)) expect(visto.get(k), k).toBe(r.fila);
      visto.set(k, r.fila);
    }
  });

  it("la migración 387 lleva la semilla literal", () => {
    expect(MIGRACION.replace(/\r\n/g, "\n")).toContain(sqlDeLaSemilla());
  });

  it("con la semilla, ninguna decisión cambia para ningún rol", () => {
    const personas = [
      { role: "admin" }, { role: "manager" }, { role: "accounting" }, { role: "sales" }, { role: "driver" }, { role: "logistics" },
      { role: "warehouse" }, { role: "warehouse", permissions: ["warehouse_ops_supervisor"] }, { role: "sales", permissions: ["notif_customer_inventory"] },
    ];
    const kinds = new Set([...KINDS_CON_PUSH, ...SEMILLA_DE_AVISOS.flatMap((r) => r.celdas.flatMap((c) => c.kinds)), "chat", "approved"]);
    for (const u of personas) for (const k of kinds) {
      expect(decideAviso(SEMILLA_DE_AVISOS, k, u), `${u.role} ${k}`).toEqual({ crear: true, leido: false, push: suenaEnElTelefono(k) });
    }
    expect(kindsQuePuedenSonar(SEMILLA_DE_AVISOS, KINDS_CON_PUSH).sort()).toEqual([...KINDS_CON_PUSH].sort());
  });
});

describe("Notification Center: lo que hace el admin", () => {
  const cambia = (fila: number, f: (r: RenglonDeAviso) => RenglonDeAviso) => SEMILLA_DE_AVISOS.map((r) => (r.fila === fila ? f(structuredClone(r)) : r));

  it("switch general apagado: no se crea para nadie, ni para quien no está en la hoja", () => {
    const cfg = cambia(14, (r) => ({ ...r, encendido: false }));
    expect(decideAviso(cfg, "rescheduled", { role: "sales" }).crear).toBe(false);
    expect(decideAviso(cfg, "rescheduled", { role: "manager" }).crear).toBe(false);
  });

  it("celda apagada: solo a ese puesto; los demás siguen igual", () => {
    const cfg = cambia(4, (r) => { r.celdas.find((c) => c.columna === "ap")!.campana = false; r.celdas.find((c) => c.columna === "ap")!.push = false; return r; });
    expect(decideAviso(cfg, "pending", { role: "accounting" }).crear).toBe(false);
    expect(decideAviso(cfg, "pending", { role: "manager" })).toEqual({ crear: true, leido: false, push: true });
  });

  it("solo push: se crea ya leído y suena; solo campana: no suena", () => {
    const soloPush = cambia(4, (r) => { r.celdas[0].campana = false; return r; });
    expect(decideAviso(soloPush, "pending", { role: "manager" })).toEqual({ crear: true, leido: true, push: true });
    const soloCampana = cambia(4, (r) => { r.celdas[0].push = false; return r; });
    expect(decideAviso(soloCampana, "pending", { role: "manager" }).push).toBe(false);
  });

  it("push encendido en una celda que era solo campana: ese kind ya puede sonar", () => {
    const cfg = cambia(7, (r) => { r.celdas[0].push = true; return r; });
    expect(decideAviso(cfg, "approved", { role: "warehouse", permissions: ["warehouse_ops_supervisor"] }).push).toBe(true);
    expect(decideAviso(cfg, "approved", { role: "warehouse" }).push).toBe(false);
    expect(kindsQuePuedenSonar(cfg, KINDS_CON_PUSH)).toContain("approved");
  });

  it("las columnas de cada persona", () => {
    expect(columnasDe({ role: "accounting" })).toEqual(["ap", "ar", "all_staff"]);
    expect(columnasDe({ role: "warehouse", permissions: ["warehouse_ops_supervisor"] })).toEqual(["wh_sup", "all_staff"]);
    expect(columnasDe({ role: "manager", permissions: ["notif_customer_inventory"] })).toEqual(["nick", "manager", "all_staff"]);
  });
});

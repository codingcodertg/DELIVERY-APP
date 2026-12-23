import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Las pantallas usan las reglas de la revisión de nómina del 2026-12-22 (las reglas se prueban en sus propios ficheros).
const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");
const entre = (s: string, a: string, b: string) => { const i = s.indexOf(a); expect(i, a).toBeGreaterThan(-1); return s.slice(i, s.indexOf(b, i + a.length)); };

describe("Remoto: editar una entrada y pagar", () => {
  const src = leer("src/components/timetracker/ManagerReports.tsx");
  it("guardar usa edicionDeSesion y sale sin escribir si nada cambió", () => {
    const f = entre(src, "async function saveEditEntry", "async function addManualEntry");
    expect(f).toContain("edicionDeSesion(");
    expect(f.indexOf("!r.cambia")).toBeLessThan(f.indexOf("updateSession("));
    expect(f.indexOf("!r.cambia")).toBeGreaterThan(-1);
    expect(f).not.toContain("durationSeconds: d.durationSeconds");
  });
  it("las horas pagadas se ven antes de guardar", () => { expect(src).toContain('t("mgr.rep.willPay"'); });
  it("pagar avisa de las solicitudes pendientes", () => {
    expect(src).toContain("solicitudesPendientes(");
    expect(src).toContain('t("mgr.rep.pendingBeforePay"');
  });
});

describe("Solicitudes: aprobar", () => {
  const src = leer("src/app/timetracker/(timetracker)/team-requests/page.tsx");
  const f = entre(src, "async function accept", "async function reject");
  it("mira si la sesión ya está pagada ANTES de aprobar la solicitud", () => {
    expect(src).toContain('estado === "pagada"');
    expect(f.indexOf("await sesionLibre(p, r.employeeUid)")).toBeGreaterThan(-1);
    expect(f.indexOf("await sesionLibre(p, r.employeeUid)")).toBeLessThan(f.indexOf("claimRequest("));
  });
  it("un ajuste descuenta lo ya guardado, y lo enseña antes", () => {
    expect(f).toContain("reparteDescuento(");
    expect(src).toContain('t("mgr.req.paidHours"');
  });
});

describe("Asignaciones: quitar", () => {
  it("los dos proveedores comprueban las horas sin pagar, y la pantalla enseña el motivo", () => {
    expect(leer("src/lib/timetracker-data-provider.tsx")).toContain("await quitaAsignacion(supabase, id)");
    expect(entre(leer("src/lib/timetracker-demo-data-provider.tsx"), "const removeAssignment", "const claimRequest")).toContain("compruebaSinPagar(");
    expect(leer("src/components/timetracker/AssignmentsPanel.tsx")).toContain('t("mgr.asn.unpaidHours"');
  });
});

describe("Hojas de tiempo: varias semanas y almuerzo por revisar", () => {
  const src = leer("src/components/timetracker/PayrollTimesheets.tsx");
  it("los totales van semana por semana", () => {
    expect(src).not.toMatch(/\bsummarize\(/);
    expect(src).not.toContain("presencialDeFichajes(");
    expect(src.match(/sumaPorSemana\(/g)).toHaveLength(2);
  });
  it("el almuerzo por revisar se ve arriba, en la tabla y en la hoja", () => {
    expect(src).toContain('t("nomina.revisarComidas"');
    expect(src.match(/t\("nomina\.revisarComida"\)/g)!.length).toBeGreaterThanOrEqual(1);
    expect(leer("src/components/timetracker/HojaSemanal.tsx")).toContain('t("nomina.revisarComida")');
  });
});

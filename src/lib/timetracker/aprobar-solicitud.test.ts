import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Session, TimeRequest } from "./types";
import { rangoLocal } from "./ajuste-de-sesion";

// Aprobar una solicitud de horas, con el manejador DE VERDAD de la pantalla (revisión del 2026-12-22): se monta la página
// con datos inventados, se busca su botón «Aceptar» y se llama. La solicitud tiene que ser del dueño de la sesión, y la
// sesión no puede estar ya dentro de un pago.
const m = vi.hoisted(() => ({ datos: {} as Record<string, unknown>, nodos: [] as unknown[] }));
vi.mock("@/lib/timetracker-data-provider", () => ({ useData: () => m.datos }));
vi.mock("@/components/timetracker/SeccionPlegable", () => ({
  SeccionPlegable: (p: { children: unknown }) => { m.nodos.push(p.children); return null; },
  useSeccionAbierta: () => ({ abierta: true, alternar: () => undefined }),
}));
vi.mock("@/components/timetracker/ClockinApprovals", () => ({
  SeccionAusenciasDecididas: () => null, SeccionAusenciasFichaje: () => null, SeccionExcepcionesFichaje: () => null, useBandejaDeFichaje: () => ({}),
}));

import TeamRequestsPage from "@/app/timetracker/(timetracker)/team-requests/page";

const DIA = "2026-12-15";
const r8a17 = rangoLocal(DIA, "08:00", "17:00");
const ses = (x: Partial<Session> = {}) => ({
  id: "s1", employeeUid: "beto", date: DIA, startMs: r8a17.startMs, endMs: r8a17.endMs, durationSeconds: 8 * 3600,
  lunchSeconds: 3600, breakSeconds: 0, idleSeconds: 0, payrollId: null, projectId: "p", assignmentId: "a", ...x,
}) as Session;
const sol = (type: "adjust" | "delete", x: Partial<TimeRequest> = {}, payload: Record<string, unknown> = {}) => ({
  id: "r1", employeeUid: "beto", type, status: "pending",
  payload: { employeeName: "Beto Prueba", sessionId: "s1", date: DIA, ...(type === "adjust" ? { fromTime: "08:00", toTime: "18:00", hours: 10 } : {}), ...payload }, ...x,
}) as TimeRequest;

const escribe = { insertSession: vi.fn(async () => ({ id: "n1" })), updateSession: vi.fn(async (..._a: unknown[]) => undefined), removeSession: vi.fn(async (..._a: unknown[]) => undefined), claimRequest: vi.fn(async () => true), logAudit: vi.fn(async () => undefined), resetRequestToPending: vi.fn(async () => undefined) };

function boton(n: unknown): (() => Promise<void>) | null {
  if (Array.isArray(n)) { for (const x of n) { const b = boton(x); if (b) return b; } return null; }
  if (!isValidElement(n)) return null;
  const p = n.props as { className?: string; onClick?: () => Promise<void>; children?: ReactNode };
  return n.type === "button" && p.className?.includes("btn-ok") ? p.onClick! : boton(p.children);
}
async function aprueba(solicitud: TimeRequest, sesiones: Session[]) {
  m.nodos = [];
  m.datos = {
    me: { id: "jefe", role: "admin" }, allRequests: [solicitud], allProjects: [], allAssignments: [], allEmployees: [], tiendas: [],
    sessionsSince: async () => sesiones, ...escribe,
  };
  renderToStaticMarkup(createElement(TeamRequestsPage));
  await boton(m.nodos)!();
}
const nadaEscrito = () => { for (const f of Object.values(escribe)) expect(f).not.toHaveBeenCalled(); };

beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal("alert", () => undefined); });

describe("aprobar", () => {
  it("un ajuste de la propia sesión se aplica, sin pagar el almuerzo", async () => {
    await aprueba(sol("adjust"), [ses()]);
    expect(escribe.updateSession).toHaveBeenCalledTimes(1);
    expect(escribe.updateSession).toHaveBeenCalledWith("s1", expect.objectContaining({ durationSeconds: 9 * 3600 }));
  });
  it("borrar la propia sesión se aplica", async () => {
    await aprueba(sol("delete"), [ses()]);
    expect(escribe.removeSession).toHaveBeenCalledWith("s1");
  });
  it("pedir las horas que ya tenía se aprueba sin tocar la sesión", async () => {
    await aprueba(sol("adjust", {}, { toTime: "17:00" }), [ses()]);
    expect(escribe.claimRequest).toHaveBeenCalledTimes(1);
    expect(escribe.updateSession).not.toHaveBeenCalled();
  });
  for (const tipo of ["adjust", "delete"] as const) {
    it(`${tipo}: la sesión de otra persona no vale, y no se escribe nada`, async () => {
      await aprueba(sol(tipo), [ses({ employeeUid: "otra" })]);
      nadaEscrito();
    });
    it(`${tipo}: sin dueño en la solicitud tampoco`, async () => {
      await aprueba(sol(tipo, { employeeUid: "" }), [ses({ employeeUid: "" })]);
      nadaEscrito();
    });
    it(`${tipo}: una sesión ya pagada no se toca y la solicitud sigue pendiente`, async () => {
      await aprueba(sol(tipo), [ses({ payrollId: "p1" })]);
      nadaEscrito();
    });
  }
  it("un ajuste solo con horas pasa por la misma comprobación", async () => {
    await aprueba(sol("adjust", {}, { fromTime: undefined, toTime: undefined }), [ses({ employeeUid: "otra" })]);
    nadaEscrito();
  });
});

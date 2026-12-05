import { describe, expect, it } from "vitest";
import { avisosDeTimeTracker, esAvisoDeTimeTracker } from "@/lib/avisos-time-tracker";
import { accionDelAviso, unificarAvisos } from "@/lib/notificaciones-todas";

describe("avisos de Time Tracker en el centro", () => {
  const pendientes = {
    timeOff: [{ id: "1", nombre: "Ana", type: "vacation", start_date: "2026-12-10", end_date: "2026-12-12" }],
    exceptions: [{ id: "2", nombre: "Beto", type: "out_of_radius", created_at: "2026-12-04T10:00:00.000Z" }],
  };
  const mias = [
    { id: "3", type: "sick", start_date: "2026-12-01", end_date: "2026-12-01", status: "approved" },
    { id: "4", type: "vacation", start_date: "2026-12-20", end_date: "2026-12-21", status: "pending" },
  ];
  it("pendientes de la bandeja, excepciones y mis decididas (no las pendientes mías)", () => {
    const r = avisosDeTimeTracker({ pendientes, mias, leidos: new Set() });
    expect(r.map((n) => n.type)).toEqual(["time_off_pending", "exception_pending", "time_off_approved"]);
    expect(r[0].messageEn).toContain("vacation");
    expect(r[0].message).toContain("vacaciones");
    expect(r.every((n) => esAvisoDeTimeTracker(n.id) && !n.read)).toBe(true);
  });
  it("lo leído se respeta; sin bandeja (no gerente) solo las mías", () => {
    const r = avisosDeTimeTracker({ pendientes: null, mias, leidos: new Set(["tt-mia-3-approved"]) });
    expect(r).toHaveLength(1);
    expect(r[0].read).toBe(true);
  });
  it("en el hub se abren en tarjeta con enlace a Time Tracker", () => {
    const [n] = unificarAvisos({ base: [], rrhh: avisosDeTimeTracker({ pendientes, mias: [], leidos: new Set() }) });
    expect(accionDelAviso(n, "hub")).toEqual({ tipo: "tarjeta", app: "rrhh", href: "/timetracker/team-requests" });
  });
});

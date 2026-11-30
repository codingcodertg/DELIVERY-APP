import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pasaFiltroDeNomina } from "./filtro-de-nomina";

const leer = (p: string) => readFileSync(join(__dirname, "../../components/timetracker", p), "utf8");

describe("Nómina · el filtro deja solo a personas remotas", () => {
  it("el remoto elegido en el filtro de empleado pasa (entra en soloUids aunque no tenga tienda)", () => {
    expect(pasaFiltroDeNomina({ id: "andres", store: null }, [], ["andres"])).toBe(true);
    expect(pasaFiltroDeNomina({ id: "otro", store: "s1" }, [], ["andres"])).toBe(false);
  });
  it("el vacío «No punches» solo sale si no hay nadie que mostrar (ni de tienda ni remoto)", () => {
    const p = leer("PayrollTimesheets.tsx");
    expect(p).toMatch(/\{entradas\.length === 0 \? \(\s*<div className="card"><p className="muted">No punches in this period\./);
    expect(p).not.toMatch(/\{ids\.length === 0 \? \(\s*<div className="card"><p className="muted">No punches/);
    // la lista única incluye a los remotos visibles, y la barra remota sale cuando hay alguno
    expect(p).toMatch(/const entradas = unionDeNomina\(enSitioVisibles, remotosVisibles\.map/);
    expect(p).toMatch(/\{remotosVisibles\.length > 0 && barraRemota\}/);
  });
});

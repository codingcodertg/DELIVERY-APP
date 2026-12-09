import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const modal = readFileSync(join(__dirname, "..", "components", "OrderModal.tsx"), "utf8");

describe("D-1213 · Marcar entregada ya: día anterior y chofer (admin)", () => {
  it("only the admin sees the date and driver fields, the date can't be in the future", () => {
    expect(modal).toContain('{showEntregarYa && me.role === "admin" && (');
    expect(modal).toContain("max={todayISO()}");
    expect(modal).toContain('u.role === "driver"');
  });
  it("after closing it, writes the driver, the day and the delivery time, out of the route", () => {
    expect(modal).toContain("diaDeEntrega <= todayISO()");
    expect(modal).toContain("pod_delivered_at: new Date(`${dia}T17:00:00-06:00`).toISOString()");
    expect(modal).toContain("...(chofer ? { assigned_driver: chofer } : {})");
  });
});

describe("D-1213 · búsqueda global", () => {
  const pagina = readFileSync(join(__dirname, "..", "app", "(app)", "page.tsx"), "utf8");
  const visibles = readFileSync(join(__dirname, "ordenes-visibles.ts"), "utf8");
  it("typing a search ignores the stage pill but stays inside the date chip (Roberto, 2026-12-09); «All» searches every date", () => {
    expect(pagina).not.toContain("if (qDiferida.trim()) return true;");
    expect(pagina).toContain("data-buscar-todas-las-fechas");
    expect(pagina).toContain('view === "board" || qDiferida.trim() ? PASTILLA_TODAS : filter');
  });
  it("a manager sees past orders only when searching, and the full history loads for it", () => {
    expect(visibles).toContain('if (ctx.me?.role === "manager" && (ctx.busqueda ?? "").trim()) return true;');
    expect(pagina).toContain('(me?.role === "manager" && q.trim())');
  });
});

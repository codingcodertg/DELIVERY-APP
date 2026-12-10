import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resumenDelHistorial, tituloDelHistorial } from "./historial";

describe("HISTORIAL de la ficha: contador y abrir solo", () => {
  const filas = [
    { kind: "employee_sales_fault" }, { kind: "employee_sales_fault", voided_at: "2026-12-01" },
    { kind: "employee_warning" }, { kind: "asset_assigned" },
  ];
  it("el admin ve las faltas (sin las borradas) y abre", () => {
    const r = resumenDelHistorial(filas, { verFaltas: true });
    expect(r).toEqual({ total: 4, faltas: 1, amonestaciones: 1, abrir: true });
    expect(tituloDelHistorial(r, "es")).toBe("HISTORIAL · 1 falta de ventas · 1 amonestación");
  });
  it("quien no es admin no cuenta faltas", () => {
    const r = resumenDelHistorial([{ kind: "employee_sales_fault" }, { kind: "asset_assigned" }], { verFaltas: false });
    expect(r).toEqual({ total: 1, faltas: 0, amonestaciones: 0, abrir: false });
    expect(tituloDelHistorial(r, "es")).toBe("HISTORIAL · 1 registro");
  });
  it("cargando: solo el título; vacío: 0 registros", () => {
    expect(tituloDelHistorial(null, "en")).toBe("HISTORY");
    expect(tituloDelHistorial(resumenDelHistorial([], { verFaltas: true }), "en")).toBe("HISTORY · 0 records");
  });
  it("la ficha usa el resumen para el título y para abrir", () => {
    const p = readFileSync("src/app/recruiting/(recruiting)/employees/page.tsx", "utf8");
    expect(p).toContain("tituloDelHistorial(resumenHistorial, lang)");
    expect(p).toContain("abierta={!!resumenHistorial?.abrir}");
  });
});

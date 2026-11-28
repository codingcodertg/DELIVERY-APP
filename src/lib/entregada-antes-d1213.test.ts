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

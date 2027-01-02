import { describe, expect, it } from "vitest";
import { notaDeLaCarga } from "./cargas-partidas";
import { notasDeLaOrden } from "./notas-de-la-orden";
import { notaDelPaso } from "./relevo";
import type { RoleNote } from "./types";

const nota = (text: string, role: RoleNote["role"] = "driver"): RoleNote => ({ id: "n1", role, text, by: "u1", by_name: "Ana", at: "2026-01-01T12:00:00Z" });

describe("notasDeLaOrden", () => {
  it("sin notas, o con notas vacías, nada", () => {
    expect(notasDeLaOrden({ delivery_notes: null, role_notes: null }, false)).toEqual([]);
    expect(notasDeLaOrden({ delivery_notes: " \n ", role_notes: [nota("  ")] }, false)).toEqual([]);
  });
  it("una nota por rol dice para quién es, qué dice y de quién", () => {
    expect(notasDeLaOrden({ delivery_notes: null, role_notes: [nota("Call first")] }, false)).toEqual(["Driver: Call first (Ana)"]);
  });
  it("lo que apunta la app sola al partir o pasar a relevo no cuenta", () => {
    for (const l of [notaDeLaCarga("DM101", "a", 2, 6), notaDelPaso("DM101", "b", "Tienda A", "Tienda B"), "Split of #DM101a — 3 pallets left behind.", "División de #DM101a — quedaron 3 pallets."]) {
      expect(notasDeLaOrden({ delivery_notes: l, role_notes: [] }, true), l).toEqual([]);
    }
  });
  it("con una línea de la app y otra de una persona, queda la de la persona", () => {
    expect(notasDeLaOrden({ delivery_notes: `Gate code at the office\n${notaDeLaCarga("DM101", "a", 2, 6)}`, role_notes: [] }, false)).toEqual(["Gate code at the office"]);
  });
  it("el motivo de una devolución sí cuenta", () => {
    expect(notasDeLaOrden({ delivery_notes: "Return of #DM101: Wrong material", role_notes: [] }, false)).toHaveLength(1);
  });
});

import { describe, expect, it } from "vitest";
import { leerOrden, ordenar, siguienteOrden, ORDEN_POR_DEFECTO } from "./orden-de-llamadas";

const xs = [
  { id: "a", created_at: "2026-12-01T00:00:00Z", phone_date: null },
  { id: "b", created_at: "2026-12-03T00:00:00Z", phone_date: "2026-12-05T00:00:00Z" },
  { id: "c", created_at: "2026-12-02T00:00:00Z", phone_date: "2026-12-09T00:00:00Z" },
];
const ids = (o: Parameters<typeof ordenar>[2]) => ordenar(xs, (x) => x, o).map((x) => x.id).join("");

describe("orden de llamadas", () => {
  it("por defecto: registro, más reciente primero", () => expect(ids(ORDEN_POR_DEFECTO)).toBe("bca"));
  it("registro antiguo primero", () => expect(ids({ campo: "registro", dir: "asc" })).toBe("acb"));
  it("agendada reciente primero, sin cita al final", () => expect(ids({ campo: "agendada", dir: "desc" })).toBe("cba"));
  it("agendada antigua primero, sin cita al final", () => expect(ids({ campo: "agendada", dir: "asc" })).toBe("bca"));
  it("pulsar el activo alterna; el otro entra en desc", () => {
    expect(siguienteOrden(ORDEN_POR_DEFECTO, "registro")).toEqual({ campo: "registro", dir: "asc" });
    expect(siguienteOrden({ campo: "registro", dir: "asc" }, "agendada")).toEqual({ campo: "agendada", dir: "desc" });
  });
  it("localStorage roto o vacío → por defecto", () => {
    expect(leerOrden(null)).toEqual(ORDEN_POR_DEFECTO);
    expect(leerOrden("{x")).toEqual(ORDEN_POR_DEFECTO);
    expect(leerOrden('{"campo":"agendada","dir":"asc"}')).toEqual({ campo: "agendada", dir: "asc" });
  });
});

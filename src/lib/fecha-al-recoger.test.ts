import { describe, expect, it } from "vitest";
import { fechaAlRecoger } from "./fecha-al-recoger";

const NOCHE = new Date("2026-12-17T03:00:00Z"); // 16-dic 9 pm en Texas

describe("fechaAlRecoger", () => {
  it("una orden sin fecha que se recoge toma la fecha de hoy en Texas", () => {
    expect(fechaAlRecoger({ delivery_date: null }, "picked_up", undefined, NOCHE)).toEqual({ delivery_date: "2026-12-16" });
  });
  it("no cambia una orden que ya tiene fecha", () => {
    expect(fechaAlRecoger({ delivery_date: "2026-12-20" }, "picked_up", undefined, NOCHE)).toBeNull();
  });
  it("solo al pasar a picked_up", () => {
    expect(fechaAlRecoger({ delivery_date: null }, "ready", undefined, NOCHE)).toBeNull();
  });
  it("respeta una fecha que ya trae la escritura y no toca relevos", () => {
    expect(fechaAlRecoger({ delivery_date: null }, "picked_up", { delivery_date: null }, NOCHE)).toBeNull();
    expect(fechaAlRecoger({ delivery_date: null, relay_step: 2 }, "picked_up", undefined, NOCHE)).toBeNull();
  });
});

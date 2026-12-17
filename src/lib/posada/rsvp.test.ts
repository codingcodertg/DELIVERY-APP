import { describe, expect, it } from "vitest";
import { validaRsvp } from "./rsvp";

describe("validación del RSVP de la posada", () => {
  it("acepta nombre y sí/no, y limpia espacios", () => {
    expect(validaRsvp({ nombre: "  María   López ", asistencia: "si", hp: "" })).toEqual({ ok: true, nombre: "María López", asistencia: "si" });
    expect(validaRsvp({ nombre: "José", asistencia: "no" })).toEqual({ ok: true, nombre: "José", asistencia: "no" });
  });

  it("el honeypot lleno se contesta bien y no se guarda", () => {
    expect(validaRsvp({ nombre: "bot", asistencia: "si", hp: "http://spam" })).toEqual({ ok: true, bot: true });
  });

  it("rechaza nombres vacíos, cortos o largos", () => {
    for (const nombre of ["", " ", "a", "x".repeat(121), 5, null]) {
      expect(validaRsvp({ nombre, asistencia: "si" })).toEqual({ ok: false, error: "nombre" });
    }
    expect(validaRsvp({ nombre: "x".repeat(120), asistencia: "si" }).ok).toBe(true);
  });

  it("rechaza otra asistencia y cuerpos raros", () => {
    expect(validaRsvp({ nombre: "Ana", asistencia: "Sí" })).toEqual({ ok: false, error: "asistencia" });
    expect(validaRsvp({ nombre: "Ana" })).toEqual({ ok: false, error: "asistencia" });
    for (const c of [null, "texto", [1], 3]) expect(validaRsvp(c)).toEqual({ ok: false, error: "formato" });
  });

  it("quita caracteres de control", () => {
    expect(validaRsvp({ nombre: "Ana" + String.fromCharCode(7) + String.fromCharCode(10) + "Ruiz", asistencia: "si" })).toEqual({ ok: true, nombre: "Ana Ruiz", asistencia: "si" });
  });
});

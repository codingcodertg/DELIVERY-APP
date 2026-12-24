import { describe, expect, it } from "vitest";
import {
  AVISO_DE_HANDOFF_S, avisoDelReloj, diasPendientes, estadoDelDia, faltaElHandoff, falloAlGuardar, guardaBorrador, leeBorrador,
  LIMITE_DE_HANDOFF_S, pideHandoff, primeraVez, resumenDelDia, rutaDelArchivo, tipoDelArchivo, TIPOS_DE_HANDOFF, usaElCronometro,
  type LecturaEnPantalla, type SesionDelReloj,
} from "./handoff";
import { diaDeSesion } from "./sesiones-por-dia";
import { CAP_CLOSE_NOTE } from "./live-session";
import { SESSION_EXPIRED } from "@/lib/session-guard";
import type { Handoff } from "./types";

const H = 3600;
type S = Parameters<typeof resumenDelDia>[0][number];
const ses = (o: Partial<S>): S => ({ id: "s", date: "2026-12-10", startMs: 0, durationSeconds: 0, isLive: false, liveNote: null, source: "timer", ...o });
const remota = { workerType: "remote", role: "employee" };
const ok = (filas: Handoff[] = [], desde = "2026-01-01"): LecturaEnPantalla => ({ estado: "ok", desde, filas });
const handoff = (day: string): Handoff => ({ employeeUid: "u", day, body: "x", filePath: null, fileName: null, fileType: null, fileSize: null, version: 1, createdAt: "", updatedAt: "", editedAt: null });
const reloj = (o: Partial<SesionDelReloj>): SesionDelReloj => ({ id: "viva", dia: "2026-12-10", inicioMs: 0, segundos: 0, corriendo: true, ...o });

describe("quién deja handoff", () => {
  it("quien usa el cronómetro (remoto y admin), no el que ficha en tienda", () => {
    expect(usaElCronometro(remota)).toBe(true);
    expect(usaElCronometro({ workerType: "inhouse", role: "admin" })).toBe(true);
    expect(usaElCronometro({ workerType: "inhouse", role: "employee" })).toBe(false);
    expect(usaElCronometro(null)).toBe(false);
  });
});

describe("cuánto lleva el día", () => {
  it("suma todas las sesiones de ese día y ninguna de otro", () => {
    const r = resumenDelDia([ses({ id: "a", durationSeconds: 6 * H }), ses({ id: "b", durationSeconds: 4 * H }), ses({ id: "c", date: "2026-12-09", durationSeconds: 9 * H })], "2026-12-10");
    expect(r).toEqual({ segundos: 10 * H, tope: false, enVivo: false });
  });
  it("la sesión que corre se cuenta una vez, con el reloj de la pantalla", () => {
    const filas = [ses({ id: "a", durationSeconds: 6 * H }), ses({ id: "viva", isLive: true, durationSeconds: 3 * H })];
    expect(resumenDelDia(filas, "2026-12-10", reloj({ segundos: 3.5 * H }))).toEqual({ segundos: 9.5 * H, tope: false, enVivo: true });
  });
  it("recién parada: vale el reloj mientras la fila siga viva, y la fila cuando llega cerrada", () => {
    const parado = reloj({ segundos: 4 * H, corriendo: false });
    expect(resumenDelDia([ses({ id: "viva", isLive: true, durationSeconds: 3 * H })], "2026-12-10", parado)).toEqual({ segundos: 4 * H, tope: false, enVivo: false });
    expect(resumenDelDia([ses({ id: "viva", durationSeconds: 3.9 * H })], "2026-12-10", parado).segundos).toBe(3.9 * H);
  });
  it("parada sin fila (sin red): cuando la fila entra con otro id no se cuenta dos veces", () => {
    const parado = reloj({ id: null, inicioMs: 1_000_000, segundos: 6 * H, corriendo: false });
    expect(resumenDelDia([], "2026-12-10", parado).segundos).toBe(6 * H);
    expect(resumenDelDia([ses({ id: "nueva", startMs: 1_000_000, durationSeconds: 6 * H })], "2026-12-10", parado).segundos).toBe(6 * H);
  });
  it("9 h 30 avisa y 10 h pide, en el segundo justo", () => {
    expect(avisoDelReloj(AVISO_DE_HANDOFF_S - 1)).toBe("nada");
    expect(avisoDelReloj(AVISO_DE_HANDOFF_S)).toBe("cerca");
    expect(avisoDelReloj(LIMITE_DE_HANDOFF_S - 1)).toBe("cerca");
    expect(avisoDelReloj(LIMITE_DE_HANDOFF_S)).toBe("pasado");
    expect(pideHandoff({ segundos: LIMITE_DE_HANDOFF_S - 1, tope: false })).toBe(false);
  });
  it("la que cerró el tope de 10 h lo pide aunque el almuerzo la deje por debajo; corregida, mandan las horas", () => {
    expect(pideHandoff(resumenDelDia([ses({ durationSeconds: 9.5 * H, liveNote: CAP_CLOSE_NOTE })], "2026-12-10"))).toBe(true);
    expect(pideHandoff(resumenDelDia([ses({ durationSeconds: 6 * H, liveNote: CAP_CLOSE_NOTE, source: "adjusted" })], "2026-12-10"))).toBe(false);
  });
});

describe("el día es el de Texas en que empezó", () => {
  const dia = (iso: string) => diaDeSesion({ date: null, startMs: Date.parse(iso) });
  it("a un minuto de la medianoche, en invierno (UTC-6) y en verano (UTC-5)", () => {
    expect(dia("2026-12-11T05:59:00Z")).toBe("2026-12-10");
    expect(dia("2026-12-11T06:00:00Z")).toBe("2026-12-11");
    expect(dia("2026-07-11T04:59:00Z")).toBe("2026-07-10");
    expect(dia("2026-07-11T05:00:00Z")).toBe("2026-07-11");
  });
  it("los días del cambio de hora", () => {
    expect(dia("2026-03-08T05:59:00Z")).toBe("2026-03-07"); // aún CST
    expect(dia("2026-03-09T04:59:00Z")).toBe("2026-03-08"); // ya CDT
    expect(dia("2026-11-01T04:59:00Z")).toBe("2026-10-31"); // aún CDT
    expect(dia("2026-11-02T05:59:00Z")).toBe("2026-11-01"); // ya CST
  });
  it("la que cruza la medianoche cuenta entera en su día de inicio", () => {
    const filas = [ses({ id: "tarde", date: null, startMs: Date.parse("2026-12-11T04:00:00Z"), durationSeconds: 5 * H }), ses({ id: "manana", durationSeconds: 5 * H })];
    expect(resumenDelDia(filas, "2026-12-10").segundos).toBe(10 * H);
    expect(resumenDelDia(filas, "2026-12-11").segundos).toBe(0);
  });
});

describe("hay, falta o no se sabe", () => {
  const largo = [ses({ durationSeconds: 10 * H })];
  const base = { persona: remota, dia: "2026-12-10", sesiones: largo, handoff: null };
  it("falta, hecho y opcional", () => {
    expect(estadoDelDia({ ...base, lectura: ok() })).toBe("falta");
    expect(estadoDelDia({ ...base, lectura: ok(), handoff: handoff("2026-12-10") })).toBe("hecho");
    expect(estadoDelDia({ ...base, lectura: ok(), sesiones: [ses({ durationSeconds: 8 * H })] })).toBe("opcional");
  });
  it("con el reloj del día corriendo todavía no falta", () => {
    expect(estadoDelDia({ ...base, lectura: ok(), sesiones: [...largo, ses({ id: "v", isLive: true })] })).toBe("en-curso");
  });
  it("sin la tabla no se enseña nada, y un fallo de lectura no acusa a nadie", () => {
    expect(estadoDelDia({ ...base, lectura: { estado: "sin-tabla" } })).toBe("oculto");
    expect(estadoDelDia({ ...base, lectura: { estado: "cargando" } })).toBe("oculto");
    expect(estadoDelDia({ ...base, lectura: { estado: "error" } })).toBe("desconocido");
    expect(diasPendientes({ persona: remota, sesiones: largo, lectura: { estado: "error" }, hoy: "2026-12-10" })).toEqual([]);
  });
  it("el que ficha en tienda no tiene; antes de la fecha de la regla no falta", () => {
    expect(estadoDelDia({ ...base, lectura: ok(), persona: { workerType: "inhouse", role: "employee" } })).toBe("oculto");
    expect(estadoDelDia({ ...base, lectura: ok([], "2026-12-11") })).toBe("opcional");
  });
  it("pendientes: los de la última semana sin handoff, el más reciente primero, con el que se acaba de parar", () => {
    const sesiones = [
      ses({ id: "viejo", date: "2026-12-01", durationSeconds: 11 * H }), ses({ id: "a", date: "2026-12-08", durationSeconds: 11 * H }),
      ses({ id: "b", date: "2026-12-09", durationSeconds: 11 * H }),
    ];
    expect(diasPendientes({ persona: remota, sesiones, lectura: ok([handoff("2026-12-09")]), hoy: "2026-12-10", reloj: reloj({ segundos: 10 * H, corriendo: false }) })).toEqual(["2026-12-10", "2026-12-08"]);
  });
});

describe("la base", () => {
  it("la migración sin aplicar se reconoce; otro error, no", () => {
    for (const code of ["42P01", "PGRST205", "42883", "PGRST202"]) expect(faltaElHandoff({ code })).toBe(true);
    expect(faltaElHandoff({ code: "42501" })).toBe(false);
    expect(faltaElHandoff(null)).toBe(false);
  });
  it("por qué no entró", () => {
    expect(falloAlGuardar({ message: "handoff_version" })).toBe("version");
    expect(falloAlGuardar(new Error("handoff_access"))).toBe("sesion");
    expect(falloAlGuardar(new Error(SESSION_EXPIRED))).toBe("sesion");
    expect(falloAlGuardar(new Error("timeout"))).toBe("red");
  });
});

describe("el archivo", () => {
  const b = (...x: number[]) => new Uint8Array([...x, ...new Array(20).fill(0)]);
  const txt = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
  it("se admite por lo que es, no por su nombre", () => {
    expect(tipoDelArchivo("raro.exe", txt("%PDF-1.7"))?.mime).toBe("application/pdf");
    expect(tipoDelArchivo("a.png", b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))?.ext).toBe("png");
    expect(tipoDelArchivo("a.JPEG", b(0xff, 0xd8, 0xff))?.ext).toBe("jpg");
    expect(tipoDelArchivo("a.xlsx", b(0x50, 0x4b, 3, 4))?.ext).toBe("xlsx");
    expect(tipoDelArchivo("a.doc", b(0xd0, 0xcf, 0x11, 0xe0))?.ext).toBe("doc");
  });
  it("lo que puede llevar un guion no pasa, tampoco disfrazado", () => {
    for (const nombre of ["a.html", "a.pdf", "a.png", "a.docx"]) expect(tipoDelArchivo(nombre, txt("<html><script>")), nombre).toBeNull();
    expect(tipoDelArchivo("a.svg", txt("<svg onload=x>"))).toBeNull();
    expect(tipoDelArchivo("a.zip", b(0x50, 0x4b, 3, 4))).toBeNull();
    expect(TIPOS_DE_HANDOFF.some((t) => /html|svg|xml$/.test(t))).toBe(false);
  });
  it("la ruta no lleva el nombre original", () => {
    expect(rutaDelArchivo("u", "2026-12-10", "id", "pdf")).toBe("u/2026-12-10/id.pdf");
  });
});

describe("en este aparato", () => {
  const caja = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  it("el borrador es de una persona y un día, y se va cuando ya está guardado", () => {
    const a = caja();
    guardaBorrador(a, "u", "2026-12-10", "hola");
    expect(leeBorrador(a, "u", "2026-12-10")).toBe("hola");
    expect(leeBorrador(a, "otra", "2026-12-10")).toBeNull();
    expect(leeBorrador(a, "u", "2026-12-11")).toBeNull();
    guardaBorrador(a, "u", "2026-12-10", "hola", "hola");
    expect(leeBorrador(a, "u", "2026-12-10")).toBeNull();
  });
  it("un almacén que falla no rompe nada", () => {
    const roto = { getItem: () => { throw new Error(); }, setItem: () => { throw new Error(); }, removeItem: () => { throw new Error(); } };
    expect(() => guardaBorrador(roto, "u", "d", "x")).not.toThrow();
    expect(leeBorrador(roto, "u", "d")).toBeNull();
    expect(primeraVez(roto, "cerca", "u", "d")).toBe(true);
  });
  it("una vez por día", () => {
    const a = caja();
    expect(primeraVez(a, "cerca", "u", "d")).toBe(true);
    expect(primeraVez(a, "cerca", "u", "d")).toBe(false);
    expect(primeraVez(a, "pedido", "u", "d")).toBe(true);
  });
});

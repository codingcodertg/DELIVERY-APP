import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BaseFalsa } from "@/test-stubs/base-falsa";

// Un almuerzo que se quedó abierto (revisión de nómina del 2026-12-22, punto 1). Se corren las acciones y el cron de
// verdad contra una base en memoria: ni Supabase, ni avisos, ni nadie real.
const falso = vi.hoisted(() => ({ base: null as unknown }));
const base = () => falso.base as BaseFalsa;

vi.mock("@/lib/timetracker/capacitacion-servidor", () => ({ corteDeCapacitacion: async () => null }));
vi.mock("@/lib/cron-boleto-base", () => ({ cronAutorizadoORBoleto: async () => true }));
vi.mock("@/lib/clockin/notify", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  pushToManagers: async () => undefined, pushToUser: async () => undefined, maybeNotifyStoreReady: async () => undefined,
  sendToSub: async () => true, fcmSiNoHayWeb: async () => undefined,
}));
vi.mock("@/lib/clockin/supabase/server", () => ({ isSupabaseConfigured: true, createClient: async () => base().cliente() }));

import { adminClock, clockOut } from "@/app/timetracker/clock-in/actions/clock";
import { editEntry } from "@/app/timetracker/clock-in/actions/reports";
import { GET as cron } from "@/app/timetracker/clock-in/api/cron/route";
import { attachLunch, summarize, type LunchRow, type PayEntry } from "./payroll";

const JEFE = "jefe", ANA = "ana", CO = "co";
// Martes 15 de diciembre de 2026, hora de Texas (UTC-6).
const T = (hhmm: string, dia = "2026-12-15") => new Date(`${dia}T${hhmm}:00-06:00`).toISOString();

const perfil = (id: string, role: string) => ({ id, role, full_name: id, company_id: CO, store_id: "t1", extra_store_ids: null, active: true, language: "es" });
function monta(usuario: string) {
  const b = new BaseFalsa();
  b.usuario = usuario;
  b.tablas.profiles = [perfil(JEFE, "owner"), perfil(ANA, "employee")];
  b.rpcs.perfiles_de_mi_equipo = b.tablas.profiles;
  falso.base = b;
  return b;
}
const turno = (x: Record<string, unknown> = {}) => ({ id: "e1", employee_id: ANA, company_id: CO, clock_in_at: T("08:00"), clock_out_at: null, status: "open", lunch_minutes: 0, edit_note: null, still_working_at: null, ...x });
const comida = (x: Record<string, unknown> = {}) => ({ id: "c1", employee_id: ANA, company_id: CO, time_entry_id: "e1", type: "leaving_while_clocked_in", reason: "lunch", note: null, left_at: T("12:00"), returned_at: null, ...x });
const horasPagadas = () => {
  const b = base();
  const filas = attachLunch(b.t("time_entries").map((e) => ({ ...e })) as unknown as PayEntry[], b.t("exceptions") as unknown as LunchRow[]);
  return summarize(filas).totalMin / 60;
};
const correCron = async () => { vi.stubGlobal("fetch", base().fetch); return cron(new Request("https://x.test/timetracker/clock-in/api/cron")); };

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://base.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-de-mentira");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(T("20:03")));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("marcar la salida: solo la pausa del turno que se cierra la impide", () => {
  const AQUI = { lat: 26, lng: -98 };
  it("un almuerzo viejo, de otro turno, no bloquea el de hoy", async () => {
    const b = monta(ANA);
    b.tablas.time_entries = [turno({ id: "ayer", clock_in_at: T("08:00", "2026-12-14"), clock_out_at: T("20:00", "2026-12-14"), status: "closed" }), turno()];
    b.tablas.exceptions = [comida({ time_entry_id: "ayer", left_at: T("12:00", "2026-12-14") })];
    expect((await clockOut("e1", AQUI)).ok).toBe(true);
    expect(b.t("time_entries").find((e) => e.id === "e1")!.status).toBe("closed");
  });
  it("el almuerzo abierto de ESTE turno sí la impide, como siempre", async () => {
    const b = monta(ANA);
    b.tablas.time_entries = [turno()];
    b.tablas.exceptions = [comida()];
    expect(await clockOut("e1", AQUI)).toMatchObject({ ok: false, message: "Termina tu almuerzo antes de marcar salida." });
  });
});

describe("cierre automático de las 8 PM con el almuerzo abierto", () => {
  it("cierra también el almuerzo a esa hora, deja la nota de revisar y paga 4 h (8:00 a 12:00), no 12 h", async () => {
    const b = monta("");
    b.tablas.time_entries = [turno()];
    b.tablas.exceptions = [comida()];
    await correCron();
    expect(b.t("time_entries")[0]).toMatchObject({ status: "closed", clock_out_at: T("20:00") });
    expect(b.t("exceptions")[0]).toMatchObject({ left_at: T("12:00"), returned_at: T("20:00") });
    expect(b.t("exceptions")[0].note).toMatch(/Review lunch/);
    expect(b.t("time_entries")[0].edit_note).toMatch(/8:00 PM cutoff.*Review lunch/);
    expect(horasPagadas()).toBe(4);
  });
  it("sin almuerzo abierto no cambia nada: ni nota de almuerzo ni horas", async () => {
    const b = monta("");
    b.tablas.time_entries = [turno()];
    b.tablas.exceptions = [comida({ returned_at: T("13:00") })];
    await correCron();
    expect(b.t("time_entries")[0].edit_note).not.toMatch(/Review lunch/);
    expect(horasPagadas()).toBe(11);
  });
  it("un almuerzo que empezó después de las 8 PM no resta horas de más ni sale negativo", async () => {
    const b = monta("");
    b.tablas.time_entries = [turno()];
    b.tablas.exceptions = [comida({ left_at: T("20:01") })];
    await correCron();
    expect(b.t("exceptions")[0].returned_at).toBe(T("20:01"));
    expect(horasPagadas()).toBe(12);
  });
  it("si no puede leer o cerrar el almuerzo, el turno espera a la siguiente vuelta en vez de pagarse entero", async () => {
    for (const fallo of ["exceptions:update", "exceptions:select#3"]) {
      const b = monta("");
      b.tablas.time_entries = [turno()];
      b.tablas.exceptions = [comida()];
      b.fallos[fallo] = "timeout";
      await correCron();
      expect(b.t("time_entries")[0].status, fallo).toBe("open");
      b.fallos = {};
      await correCron();
      expect(b.t("time_entries")[0].clock_out_at, fallo).toBe(T("20:00"));
      expect(horasPagadas(), fallo).toBe(4);
    }
  });
});

describe("un gerente marca la salida con el almuerzo abierto", () => {
  it("cierra el almuerzo a la misma hora y deja la nota", async () => {
    vi.setSystemTime(new Date(T("17:00")));
    const b = monta(JEFE);
    b.tablas.time_entries = [turno()];
    b.tablas.exceptions = [comida()];
    expect(await adminClock({ employeeId: ANA, action: "out", reason: "sin señal" })).toEqual({ ok: true, action: "out" });
    expect(b.t("exceptions")[0].returned_at).toBe(T("17:00"));
    expect(b.t("time_entries")[0].edit_note).toMatch(/sin señal.*Review lunch/);
    expect(horasPagadas()).toBe(4);
  });
  it("si el turno no se pudo cerrar, el almuerzo vuelve a quedar abierto", async () => {
    vi.setSystemTime(new Date(T("17:00")));
    const b = monta(JEFE);
    b.tablas.time_entries = [turno()];
    b.tablas.exceptions = [comida()];
    b.fallos["time_entries:update"] = "timeout";
    expect((await adminClock({ employeeId: ANA, action: "out", reason: "x" })).ok).toBe(false);
    expect(b.t("exceptions")[0]).toMatchObject({ returned_at: null, note: null });
  });
});

describe("corregir el turno reutiliza el almuerzo que quedó abierto", () => {
  const cerrado = (x: Record<string, unknown> = {}) => turno({ clock_out_at: T("20:00"), status: "closed", ...x });
  const corrige = (x: Record<string, unknown> = {}) => editEntry({
    id: "e1", clockIn: "2026-12-15T08:00", clockOut: "2026-12-15T17:00", lunch: 60, lunchStart: "2026-12-15T12:00", lunchEnd: "2026-12-15T13:00", ...x,
  } as Parameters<typeof editEntry>[0]);

  it("no crea otra fila: la misma pausa se cierra con las horas del gerente, y se quita la marca", async () => {
    const b = monta(JEFE);
    b.tablas.time_entries = [cerrado()];
    b.tablas.exceptions = [comida()];
    expect(await corrige()).toEqual({ ok: true });
    expect(b.t("exceptions")).toHaveLength(1);
    expect(b.t("exceptions")[0]).toMatchObject({ id: "c1", returned_at: T("13:00") });
    expect(horasPagadas()).toBe(8);
  });
  it("con otra comida ya cerrada, corrige solo la que quedó abierta y descuenta las dos", async () => {
    const b = monta("");
    b.tablas.time_entries = [turno()];
    b.tablas.exceptions = [comida({ id: "c0", left_at: T("10:00"), returned_at: T("10:30") }), comida()];
    await correCron();
    b.usuario = JEFE;
    expect(await corrige()).toEqual({ ok: true });
    expect(b.t("exceptions")).toHaveLength(2);
    expect(b.t("exceptions").every((x) => !/Review lunch/.test(String(x.note)))).toBe(true);
    expect(horasPagadas()).toBe(7.5);
  });
  it("cerrar el turno sin decir nada del almuerzo abierto no se deja: hay que poner el regreso o decir que no hubo", async () => {
    const b = monta(JEFE);
    b.tablas.time_entries = [turno()];
    b.tablas.exceptions = [comida()];
    expect((await corrige({ lunch: 0, lunchStart: null, lunchEnd: null })).ok).toBe(false);
    expect(b.t("time_entries")[0].status).toBe("open");
    expect(await corrige({ lunch: 0, lunchStart: null, lunchEnd: null, sinComida: true })).toEqual({ ok: true });
    expect(b.t("exceptions")).toHaveLength(0);
    expect(horasPagadas()).toBe(9);
  });
  it("si el turno sigue abierto, el almuerzo en curso no se toca", async () => {
    const b = monta(JEFE);
    b.tablas.time_entries = [turno()];
    b.tablas.exceptions = [comida()];
    expect(await corrige({ clockOut: null, lunch: 0, lunchStart: null, lunchEnd: null })).toEqual({ ok: true });
    expect(b.t("exceptions")[0]).toMatchObject({ returned_at: null });
  });
  it("si no puede leer las comidas, no guarda", async () => {
    const b = monta(JEFE);
    b.tablas.time_entries = [cerrado()];
    b.tablas.exceptions = [comida()];
    b.fallos["exceptions:select"] = "timeout";
    expect((await corrige()).ok).toBe(false);
    expect(b.t("time_entries")[0].clock_out_at).toBe(T("20:00"));
  });
});

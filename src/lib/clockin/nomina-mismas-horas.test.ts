import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { BaseFalsa } from "@/test-stubs/base-falsa";

// Todas las pantallas y archivos de nómina dan las MISMAS horas y las MISMAS personas (revisión del 2026-12-22, puntos 6
// y 8b, y la lectura de comidas que fallaba en silencio). Las acciones y rutas de verdad, contra una base en memoria.
const falso = vi.hoisted(() => ({ base: null as unknown }));
const base = () => falso.base as BaseFalsa;

vi.mock("@/lib/timetracker/capacitacion-servidor", () => ({ corteDeCapacitacion: async () => null }));
vi.mock("@/lib/clockin/notify", () => ({ pushToManagers: async () => undefined, pushToUser: async () => undefined, maybeNotifyStoreReady: async () => undefined }));
vi.mock("@/lib/clockin/supabase/server", () => ({ isSupabaseConfigured: true, createClient: async () => base().cliente() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { if (base().fallos.admin) throw new Error("sin llave"); return base().cliente(); } }));
vi.mock("@/lib/timetracker/timezone-server", () => ({ businessTimeZone: async () => "America/Chicago" }));

import { getMyDay } from "@/app/timetracker/clock-in/actions/clock";
import { getEmployeeWeek, getPayrollPeriod } from "@/app/timetracker/clock-in/actions/reports";
import { GET as csv } from "@/app/timetracker/clock-in/api/reports/export/route";
import { GET as xlsx } from "@/app/timetracker/clock-in/api/reports/xlsx/route";
import { summarize } from "./payroll";

const SEMANA = "2026-12-11"; // viernes
const T = (hhmm: string, dia: string) => new Date(`${dia}T${hhmm}:00-06:00`).toISOString();
const perfil = (id: string, role: string, active = true) => ({ id, role, full_name: id, company_id: "co", store_id: "t1", extra_store_ids: null, active });

function monta(usuario = "jefe") {
  const b = new BaseFalsa();
  b.usuario = usuario;
  b.tablas.profiles = [perfil("jefe", "owner"), perfil("gerente", "manager"), perfil("ana", "employee"), perfil("eva", "employee", false)];
  b.rpcs.perfiles_de_mi_equipo = b.tablas.profiles;
  b.tablas.job_sites = [{ id: "t1", name: "Tienda", company_id: "co" }];
  b.tablas.employee_settings = [{ id: "ana", active: true }, { id: "eva", active: false }];
  // Eva se fue el miércoles de esa semana.
  b.tablas["recruiting.employee_files"] = [
    { profile_id: "ana", date_left: null, store: "Tienda" }, { profile_id: "eva", date_left: "2026-12-16", store: "Tienda" },
  ];
  const turno = (id: string, quien: string, dia: string) => ({ id, employee_id: quien, company_id: "co", clock_in_at: T("08:00", dia), clock_out_at: T("17:00", dia), status: "closed", lunch_minutes: 0, manual: false, edit_note: null });
  const almuerzo = (id: string, quien: string, dia: string) => ({ id: `c-${id}`, employee_id: quien, time_entry_id: id, type: "leaving_while_clocked_in", reason: "lunch", note: null, left_at: T("12:00", dia), returned_at: T("13:00", dia) });
  b.tablas.time_entries = [turno("a1", "ana", "2026-12-14"), turno("a2", "ana", "2026-12-15"), turno("e1", "eva", "2026-12-15")];
  b.tablas.exceptions = [almuerzo("a1", "ana", "2026-12-14"), almuerzo("a2", "ana", "2026-12-15"), almuerzo("e1", "eva", "2026-12-15")];
  falso.base = b;
  return b;
}

const pide = (que: string) => new Request(`https://x.test/r?${que}&week=${SEMANA}`);
async function pantalla(): Promise<Record<string, number>> {
  const r = await getPayrollPeriod(SEMANA);
  if (!r.ok) throw new Error(r.message);
  const gente = new Set(r.people.map((p) => p.id));
  const ids = [...new Set(r.entries.map((e) => e.employee_id))].filter((id) => gente.has(id)).sort();
  return Object.fromEntries(ids.map((id) => [id, summarize(r.entries.filter((e) => e.employee_id === id)).totalMin / 60]));
}
async function enCsv(): Promise<Record<string, number>> {
  const texto = await (await csv(pide("type=summary"))).text();
  return Object.fromEntries(texto.split("\r\n").slice(1, -1).map((l) => l.split(",")).map((c) => [c[0], Number(c[3])]));
}
async function enExcel(): Promise<Record<string, number>> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await (await xlsx(pide("x=1"))).arrayBuffer());
  const out: Record<string, number> = {};
  wb.eachSheet((ws) => ws.eachRow((r) => { if (r.getCell(6).value === "TOTAL") out[String(r.getCell(1).value)] = Number(r.getCell(7).value); }));
  return out;
}

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(T("18:00", "2026-12-15"))); });
afterEach(() => { vi.useRealTimers(); });

describe("las mismas personas en la pantalla, el CSV y el Excel", () => {
  for (const quien of ["jefe", "gerente"]) {
    it(`quien se dio de baja esa semana sale en los tres (${quien})`, async () => {
      monta(quien);
      const esperado = { ana: 16, eva: 8 };
      expect(await enExcel()).toEqual(esperado);
      expect(await enCsv()).toEqual(esperado);
      expect(await pantalla()).toEqual(esperado);
    });
  }
  it("si no se pueden leer las bajas de RH, nadie con horas desaparece", async () => {
    const b = monta();
    b.fallos.admin = "sin llave";
    expect(await enExcel()).toEqual({ ana: 16, eva: 8 });
    expect(await enCsv()).toEqual({ ana: 16, eva: 8 });
    expect(await pantalla()).toEqual({ ana: 16, eva: 8 });
  });
  it("exportar no escribe nada en las fichas", async () => {
    const b = monta();
    b.tablas.employee_settings = [{ id: "eva", active: true }];
    await enExcel(); await enCsv();
    expect(b.t("employee_settings")).toEqual([{ id: "eva", active: true }]);
  });
});

describe("el almuerzo fichado se resta igual fuera de Nómina", () => {
  it("«Week» de Empleados da las horas de Nómina", async () => {
    monta();
    const r = await getEmployeeWeek("ana", SEMANA);
    expect(r).toMatchObject({ ok: true, totalMin: 16 * 60 });
  });
  it("«semana de pago» del reloj también", async () => {
    monta("ana");
    expect(await getMyDay()).toMatchObject({ ok: true, weekMinutes: 16 * 60, todayMinutes: 8 * 60 });
  });
  it("un turno en marcha cuenta hasta ahora, sin su almuerzo ya terminado", async () => {
    const b = monta("ana");
    Object.assign(b.t("time_entries").find((e) => e.id === "a2")!, { clock_out_at: null, status: "open" });
    expect(await getMyDay()).toMatchObject({ ok: true, todayMinutes: 9 * 60 });
  });
});

describe("si falla la lectura de las comidas o de los fichajes, sale un error y no un total sin descuento", () => {
  for (const tabla of ["exceptions", "time_entries"]) {
    it(tabla, async () => {
      const b = monta();
      b.fallos[`${tabla}:select`] = "canceling statement due to statement timeout";
      expect((await getPayrollPeriod(SEMANA)).ok).toBe(false);
      expect((await getEmployeeWeek("ana", SEMANA)).ok).toBe(false);
      for (const r of [await csv(pide("type=summary")), await csv(pide("type=detail")), await xlsx(pide("x=1"))]) {
        expect(r.status).toBe(500);
        expect(await r.text()).not.toContain("16");
      }
      b.usuario = "ana";
      expect((await getMyDay()).ok).toBe(false);
    });
  }
});

describe("un almuerzo por revisar se ve también en los archivos", () => {
  it("el CSV de detalle y el Excel llevan la nota", async () => {
    const b = monta();
    Object.assign(b.t("exceptions")[1], { returned_at: T("17:00", "2026-12-15"), note: "Review lunch — return not punched" });
    Object.assign(b.t("time_entries")[1], { edit_note: "x · Review lunch — return not punched" });
    expect(await (await csv(pide("type=detail"))).text()).toContain("Review lunch");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await (await xlsx(pide("x=1"))).arrayBuffer());
    const notas: string[] = [];
    wb.eachSheet((ws) => ws.eachRow((r) => { notas.push(String(r.getCell(8).value ?? "")); }));
    expect(notas.filter((n) => n.includes("Review lunch"))).toHaveLength(1);
  });
});

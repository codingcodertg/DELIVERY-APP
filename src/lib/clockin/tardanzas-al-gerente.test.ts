import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BaseFalsa } from "@/test-stubs/base-falsa";

// El cron del fichaje de verdad contra una base en memoria: quién recibe que alguien llega tarde (el dueño, 2026-12-28).
const falso = vi.hoisted(() => ({ push: [] as { a: string; url?: string; tag?: string }[] }));
vi.mock("@/lib/cron-boleto-base", () => ({ cronAutorizadoORBoleto: async () => true }));
vi.mock("@/lib/clockin/notify", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  empujaASusAparatos: async (a: string, _s: unknown, m: { url?: string; tag?: string }) => { falso.push.push({ a, url: m.url, tag: m.tag }); },
}));
import { GET as cron } from "@/app/timetracker/clock-in/api/cron/route";

// Martes 15 de diciembre de 2026, hora de Texas.
const T = (hhmm: string, dia = "2026-12-15") => new Date(`${dia}T${hhmm}:00-06:00`).toISOString();
const tt = (id: string, role: string, store_id: string | null) => ({ id, role, full_name: id, company_id: "co", store_id, extra_store_ids: [], active: true, language: "es" });
const hub = (id: string, role: string, store: string | null) => ({ id, role, store, visible_stores: null, left_at: null });
let b: BaseFalsa;
const turno = (employee_id: string, x: Record<string, unknown> = {}) => ({ id: `t-${employee_id}`, employee_id, company_id: "co", shift_date: "2026-12-15", start_time: "08:00", end_time: "17:00", lunch_start_time: null, ...x });
const corre = async () => (await cron(new Request("https://x.test/timetracker/clock-in/api/cron"))).json() as Promise<{ fired: number; sinGerente?: number }>;
/** Los avisos de un tipo: quién los tiene en su campana. */
const quienTiene = (tipo: string) => b.t("notifications").filter((n) => String(n.type).startsWith(tipo)).map((n) => n.employee_id).sort();

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://base.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave-de-mentira");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(T("08:10")));
  falso.push = [];
  b = new BaseFalsa();
  b.tablas.profiles = [tt("admin", "owner", null), tt("robert", "owner", null), tt("g-pharr", "employee", null), tt("g-bro", "employee", "s-bro"), tt("ana", "employee", "s-pha"), tt("sin", "employee", null)];
  b.tablas["public.profiles"] = [hub("admin", "admin", null), hub("robert", "admin", null), hub("g-pharr", "manager", "RDZ Pharr"), hub("g-bro", "manager", "RDZ Brownsville"), hub("ana", "sales", "RDZ Pharr"), hub("sin", "sales", null)];
  b.tablas.job_sites = [{ id: "s-pha", name: "Pharr" }, { id: "s-bro", name: "Brownsville" }];
  vi.stubGlobal("fetch", b.fetch);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("llegó tarde", () => {
  it("lo recibe el gerente de su tienda y nadie más; el push abre el Notification Center", async () => {
    b.tablas.scheduled_shifts = [turno("ana")];
    await corre();
    expect(quienTiene("mgr_late")).toEqual(["g-pharr"]);
    expect(quienTiene("not_clocked_in")).toEqual(["ana"]);
    expect(falso.push.filter((x) => x.tag?.startsWith("mgr_late"))).toEqual([{ a: "g-pharr", url: "/home/notificaciones", tag: "mgr_late:ana:t-ana" }]);
  });
  it("una sola vez, aunque el cron corra cada 5 minutos", async () => {
    b.tablas.scheduled_shifts = [turno("ana")];
    for (const h of ["08:10", "08:15", "11:00"]) { vi.setSystemTime(new Date(T(h))); await corre(); }
    expect(quienTiene("mgr_late")).toEqual(["g-pharr"]);
  });
  it("al publicar: lo que hoy ya salió a los administradores no vuelve a salir; el turno siguiente, sí, al gerente", async () => {
    b.tablas.scheduled_shifts = [turno("ana")];
    b.tablas.notifications = [{ employee_id: "admin", type: "mgr_late:ana:t-ana", created_at: T("08:07") }];
    await corre();
    expect(quienTiene("mgr_late")).toEqual(["admin"]);
    b.tablas.scheduled_shifts = [turno("ana"), turno("ana", { id: "t2", start_time: "08:01" })];
    await corre();
    expect(quienTiene("mgr_late")).toEqual(["admin", "g-pharr"]);
  });
  it("quien llega tarde no puede callar su aviso creando antes la fila a su nombre (ni la de un compañero)", async () => {
    b.tablas.scheduled_shifts = [turno("ana")];
    b.tablas.notifications = [
      { employee_id: "ana", type: "mgr_late:ana:t-ana", created_at: T("08:01") },
      { employee_id: "sin", type: "mgr_late:ana:t-ana", created_at: T("08:01") },
    ];
    await corre(); await corre();
    expect(quienTiene("mgr_late")).toEqual(["ana", "g-pharr", "sin"]);
  });
  it("tampoco si quien llega tarde es administrador en Time Tracker", async () => {
    b.tablas.profiles.find((p) => p.id === "robert")!.store_id = "s-pha";
    b.tablas.scheduled_shifts = [turno("robert")];
    b.tablas.notifications = [{ employee_id: "robert", type: "mgr_late:robert:t-robert", created_at: T("08:01") }];
    await corre();
    expect(quienTiene("mgr_late")).toEqual(["g-pharr", "robert"]);
  });
  it("si no se puede leer lo ya enviado, espera: no avisa dos veces", async () => {
    b.tablas.scheduled_shifts = [turno("ana")];
    await corre();
    b.fallos["notifications:select"] = "timeout";
    vi.setSystemTime(new Date(T("08:15")));
    await corre();
    b.fallos = {};
    await corre();
    expect(quienTiene("mgr_late")).toEqual(["g-pharr"]);
  });
  it("sin gerente que lo reciba (sin tienda, o es el propio gerente) no va a nadie, tampoco al admin, y queda contado", async () => {
    b.tablas.scheduled_shifts = [turno("sin"), turno("g-bro")];
    expect((await corre()).sinGerente).toBe(2);
    expect(quienTiene("mgr_late")).toEqual([]);
    expect(quienTiene("not_clocked_in")).toEqual(["g-bro", "sin"]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
  it("si no se puede leer quién es gerente, espera a la vuelta siguiente: no se pierde ni va a los administradores", async () => {
    b.tablas.scheduled_shifts = [turno("ana")];
    b.fallos["public.profiles:select"] = "timeout";
    await corre();
    expect(quienTiene("mgr_late")).toEqual([]);
    b.fallos = {};
    vi.setSystemTime(new Date(T("08:15")));
    await corre();
    expect(quienTiene("mgr_late")).toEqual(["g-pharr"]);
  });
});

describe("lo demás de puntualidad, y lo que no cambia", () => {
  const abierto = (x: Record<string, unknown> = {}) => ({ id: "e1", employee_id: "ana", company_id: "co", clock_in_at: T("08:00"), clock_out_at: null, status: "open", still_working_at: null, ...x });
  it("no marcó salida y no volvió a su hora: también al gerente de su tienda", async () => {
    vi.setSystemTime(new Date(T("17:40")));
    b.tablas.scheduled_shifts = [turno("ana")];
    b.tablas.time_entries = [abierto()];
    b.tablas.exceptions = [{ id: "x1", employee_id: "ana", company_id: "co", type: "leaving_while_clocked_in", reason: "errand", left_at: T("16:00"), expected_return_at: T("17:00"), returned_at: null }];
    await corre();
    expect(quienTiene("mgr_forgot_clockout")).toEqual(["g-pharr"]);
    expect(quienTiene("mgr_away_overdue")).toEqual(["g-pharr"]);
  });
  it("salida automática y horas extra de más: a los administradores, como siempre", async () => {
    vi.setSystemTime(new Date(T("20:03")));
    b.tablas.time_entries = [abierto(), abierto({ id: "e0", clock_in_at: T("08:00", "2026-12-12"), clock_out_at: T("08:00", "2026-12-14"), status: "closed" })];
    await corre();
    expect(quienTiene("mgr_auto_clocked_out")).toEqual(["admin", "robert"]);
    expect(quienTiene("mgr_excess_overtime")).toEqual(["admin", "robert"]);
  });
});

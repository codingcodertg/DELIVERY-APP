// Modo demo (NEXT_PUBLIC_LOCAL_MODE=true): las acciones del servidor de fichaje que las pantallas de Nómina,
// Horario, Mis secciones, Semana del empleado, Geocercas y Viajes llaman directamente. Sin sesión devolverían
// «Not signed in»; en modo demo devuelven la misma forma con datos INVENTADOS de `demo-data.ts`. No escriben
// nada y no tocan la base. Este archivo NO es «use server»: solo lo importan las acciones, que lo ramifican
// con `if (LOCAL_MODE)` como la pantalla de Nómina (payroll/page.tsx).
import { DEMO_EMPLOYEES } from "@/lib/timetracker/demo-data";
import type { PayEntry } from "@/lib/clockin/payroll";
import { payPeriodDates } from "@/lib/clockin/schedule";
import { hoyCentral } from "@/lib/hoy-central";

const DIA_MS = 86_400_000;
const hoyISO = () => hoyCentral();
/** Un día de la semana de pago, a las 08:00 (hora central = 14:00 UTC en noviembre). */
const enHora = (dia: string, hh: number, mm: number) => `${dia}T${String(hh + 6).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00.000Z`;

/** Las tiendas demo: cada presencial tiene la suya (su «tienda» en la semilla). */
export const SITIOS = [
  { id: "s-mcallen", name: "McAllen Store", latitude: 26.2034, longitude: -98.23, radius_meters: 150, padding_meters: 25 },
  { id: "s-pharr", name: "Pharr Warehouse", latitude: 26.1948, longitude: -98.1836, radius_meters: 150, padding_meters: 25 },
  { id: "s-edinburg", name: "Edinburg Office", latitude: 26.3017, longitude: -98.1633, radius_meters: 120, padding_meters: 0 },
];
const SITIO_DE: Record<string, string> = { "u-carla": "s-mcallen", "u-pedro": "s-pharr", "u-lucia": "s-edinburg" };
const presenciales = () => DEMO_EMPLOYEES.filter((e) => e.workerType === "inhouse");
const semana = (periodStart?: string) => payPeriodDates(periodStart && /^\d{4}-\d{2}-\d{2}$/.test(periodStart) ? new Date(`${periodStart}T12:00:00Z`) : new Date());
const diasHastaHoy = (dias: string[]) => dias.filter((d) => d <= hoyISO());

/** Fichajes de los presenciales, de lunes a viernes de la semana (solo los días ya pasados o de hoy). */
function fichajesDeLaSemana(dias: string[]): PayEntry[] {
  return presenciales().flatMap((e) =>
    diasHastaHoy(dias.slice(0, 5)).map((d) => ({
      id: `fd-${e.id}-${d}`,
      employee_id: e.id,
      clock_in_at: enHora(d, 8, 0),
      clock_out_at: enHora(d, 16, 30),
      lunch_minutes: 30,
      status: "closed",
      manual: false,
      edit_note: null,
      // Carla va en varias tiendas: cada fichaje lleva la suya (350). Los demás, ninguna.
      work_store_id: e.multiStore ? (d.endsWith("3") ? "s-pharr" : "s-mcallen") : null,
    })),
  );
}
const minutosDe = (e: PayEntry) => (new Date(e.clock_out_at ?? e.clock_in_at).getTime() - new Date(e.clock_in_at).getTime()) / 60000 - (e.lunch_minutes ?? 0);

export function demoPayrollPeriod(periodStart: string) {
  const dias = semana(periodStart);
  const entries = fichajesDeLaSemana(dias);
  const gente = DEMO_EMPLOYEES.filter((e) => entries.some((x) => x.employee_id === e.id) || e.workerType === "remote");
  return {
    ok: true as const,
    signedOff: false,
    isOwner: true,
    approved: [] as string[],
    people: gente.map((e) => ({
      id: e.id, name: e.fullName, store: SITIO_DE[e.id] ?? null,
      scheduledMin: e.workerType === "inhouse" ? 2400 : 0, remote: e.workerType === "remote",
    })),
    stores: SITIOS.map((s) => ({ key: s.id, name: s.name })),
    entries,
  };
}

export function demoScheduleWeek(periodStart?: string) {
  const week = semana(periodStart);
  return {
    ok: true as const,
    week,
    people: DEMO_EMPLOYEES.map((e) => ({
      id: e.id, full_name: e.fullName, default_schedule: null, store_id: SITIO_DE[e.id] ?? null, custom_schedule: null,
    })),
    sites: SITIOS.map((s) => ({ id: s.id, name: s.name })),
    shifts: presenciales().flatMap((e) =>
      week.slice(0, 5).map((d) => ({
        id: `sh-${e.id}-${d}`, employee_id: e.id, shift_date: d, start_time: "08:00:00", end_time: "16:30:00",
        lunch_minutes: 30, site_id: SITIO_DE[e.id] ?? null,
      })),
    ),
  };
}

export function demoEmployeeWeek(employeeId: string, periodStart?: string) {
  const period = semana(periodStart);
  const punches = fichajesDeLaSemana(period).filter((e) => e.employee_id === employeeId).map((e) => ({
    id: e.id, clockInAt: e.clock_in_at, clockOutAt: e.clock_out_at, minutes: Math.round(minutosDe(e)), onSite: true, manual: false,
  }));
  const totalMin = punches.reduce((a, p) => a + p.minutes, 0);
  return {
    ok: true as const, period, punches, breaks: [] as { id: string; reason: string; leftAt: string; returnedAt: string | null; minutes: number }[],
    totalMin, lunchMin: punches.length * 30, outMin: 0,
  };
}

export function demoMiHorario() {
  const week = semana();
  return {
    ok: true as const,
    data: {
      week,
      shifts: week.slice(0, 5).map((d) => ({ shift_date: d, start_time: "09:00:00", end_time: "17:00:00", lunch_minutes: 60, site: "McAllen Store" })),
      off: [] as { type: string; start_date: string; end_date: string }[],
    },
  };
}

export function demoMisNotas() {
  const ahora = Date.now();
  return {
    ok: true as const,
    notes: [
      { id: "n-1", note: "Llegué tarde por la lluvia; avisé al gerente.", created_at: new Date(ahora - 2 * DIA_MS).toISOString() },
      { id: "n-2", note: "Cambié el almuerzo a 45 min con permiso.", created_at: new Date(ahora - DIA_MS).toISOString() },
    ],
  };
}

export function demoBoletin() {
  return {
    ok: true as const,
    data: {
      desde: hoyISO().slice(0, 8) + "01", onTimeDays: 9, lateCount: 1, lateMinTotal: 12, earlyDepartures: 0,
      missed: 0, workedMins: 2340, longLunches: 1,
    },
  };
}

export function demoGeofences() {
  return {
    ok: true as const,
    sites: SITIOS.map((s, i) => ({
      id: s.id, name: s.name, active: i !== 2,
      latitude: s.latitude, longitude: s.longitude, radius_meters: s.radius_meters, padding_meters: s.padding_meters,
      boundary: null,
    })),
  };
}

export function demoMyTrip() {
  const ahora = Date.now();
  return {
    ok: true as const,
    mode: "runner" as const,
    vehicles: [{ id: "v-1", name: "Van 1 · Ford Transit" }, { id: "v-2", name: "Pickup 2" }],
    trip: { id: "t-1", startedAt: new Date(ahora - 2 * 3600_000).toISOString(), vehicleId: "v-1", paused: false, startOdometer: 81250 },
    stops: [
      { id: "st-1", label: "Cliente Norte", arrivedAt: new Date(ahora - 90 * 60_000).toISOString(), departedAt: new Date(ahora - 60 * 60_000).toISOString() },
      { id: "st-2", label: "Bodega Pharr", arrivedAt: new Date(ahora - 30 * 60_000).toISOString(), departedAt: null },
    ],
    currentVehicleId: "v-1",
    clockedIn: true,
  };
}

export function demoMyDay() {
  const ahora = Date.now();
  const entrada = new Date(ahora - 2 * 3600_000).toISOString();
  const semana = payPeriodDates();
  return {
    ok: true as const,
    companyId: "demo",
    userId: "u-admin",
    // La tienda del fichaje (350): la del día, para quien va en varias tiendas en la demo (`u-carla`, McAllen).
    open: { id: "fd-hoy", clockInAt: entrada, tienda: "McAllen Store", tiendaId: "s-mcallen" },
    tiendaDisponible: true,
    leave: null,
    shift: { start: "08:00", end: "16:30", lunch: 30, site: "McAllen Store" },
    scheduledMinutes: 2400,
    scheduledDays: 5,
    periodStart: semana[0],
    periodEnd: semana[6],
    today: [{ id: "fd-hoy", clockInAt: entrada, clockOutAt: null, minutes: 120, tienda: "McAllen Store" }],
    breaks: [] as { id: string; reason: string; leftAt: string; returnedAt: string | null; minutes: number }[],
    lunchMinutes: 0,
    outMinutes: 0,
    todayMinutes: 120,
    weekMinutes: 120,

  };
}

/**
 * Calendario de ausencias en modo demo (calendario-permisos): solicitudes INVENTADAS del mes en curso, de varios
 * grupos y tiendas, con aprobadas, pendientes, una denegada y cambios de turno; un día con más de tres personas.
 */
type FilaDemoCal = {
  id: string; employee_id: string; nombre: string; type: string; start_date: string; end_date: string; status: string;
  note: string | null; manager_comment: string | null; grupo: string | null; tienda: string | null;
};
function filasDemoDelCalendario(): FilaDemoCal[] {
  const mes = hoyISO().slice(0, 7);
  const d = (n: number) => `${mes}-${String(n).padStart(2, "0")}`;
  const gente = [
    { id: "u-carla", nombre: "Carla Cajera", grupo: "sales", tienda: "RDZ McAllen" },
    { id: "u-pedro", nombre: "Pedro Piso", grupo: "warehouse", tienda: "RDZ Pharr" },
    { id: "u-lucia", nombre: "Lucia Logistica", grupo: "accounting", tienda: "RDZ Edinburg" },
    // Mismo id que el chofer demo de Entregas (demo-data, u-drv): en /calendar su vacación baja el cupo del día (369).
    { id: "u-drv", nombre: "Diego Driver", grupo: "driver", tienda: "RDZ Pharr" },
    { id: "u-sofia", nombre: "Sofia Ventas", grupo: "sales", tienda: "RDZ Brownsville" },
    { id: "u-jorge", nombre: "Jorge Bodega", grupo: "warehouse", tienda: "RDZ Pharr" },
  ];
  const fila = (i: number, p: number, type: string, a: number, b: number, status: string, note: string | null = null): FilaDemoCal => ({
    id: `demo-off-${i}`, employee_id: gente[p].id, nombre: gente[p].nombre, type, start_date: d(a), end_date: d(b), status,
    note, manager_comment: null, grupo: gente[p].grupo, tienda: gente[p].tienda,
  });
  return [
    fila(1, 0, "vacation", 21, 26, "approved", "Christmas with family"),
    fila(2, 1, "vacation", 22, 24, "pending", "Trip to Monterrey"),
    fila(3, 2, "sick", 9, 10, "approved"),
    fila(4, 3, "vacation", 23, 23, "approved"),
    fila(5, 4, "vacation", 23, 31, "pending", "Holidays"),
    fila(6, 5, "vacation", 14, 16, "denied", "Asked late"),
    fila(7, 3, "shift_swap", 12, 12, "pending", "Swap Saturday with Jorge"),
    fila(8, 4, "schedule_change", 4, 4, "approved", "Comes in at 10:00"),
    fila(9, 5, "sick", 2, 3, "approved"),
  ];
}
export function demoCalendarioDeAusencias(desde: string, hasta: string): { ok: true; ausencias: FilaDemoCal[] } {
  return { ok: true, ausencias: filasDemoDelCalendario().filter((f) => f.start_date <= hasta && f.end_date >= desde) };
}
/** La bandeja en demo: las pendientes del calendario demo y ninguna excepción. */
export function demoPendientesDeBandeja() {
  const timeOff = filasDemoDelCalendario().filter((f) => f.status === "pending")
    .map((f) => ({ id: f.id, employee_id: f.employee_id, nombre: f.nombre, type: f.type, start_date: f.start_date, end_date: f.end_date, note: f.note }));
  return { ok: true as const, timeOff, exceptions: [] as {
    id: string; employee_id: string; nombre: string; type: string; reason: string | null; note: string | null; created_at: string; left_at: string | null;
  }[] };
}

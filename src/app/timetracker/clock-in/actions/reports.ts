"use server";

import { corteDeCapacitacion } from "@/lib/timetracker/capacitacion-servidor";
import { demoPayrollPeriod, demoEmployeeWeek } from "./demo-local";
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
import { createClient, isSupabaseConfigured } from "@/lib/clockin/supabase/server";
import { minutosDeVentanas, validaTurno, type VentanaComida } from "@/lib/clockin/comida";
import { centralWallToUtc } from "@/lib/clockin/tz";
import { canManageEmployee, isPeriodLocked, periodStartOf, type Me } from "@/lib/clockin/mgrScope";
import { delEquipo, perfilesDeMiEquipo, personaDeMiEquipo } from "@/lib/clockin/equipo";
import { fechasDeRH, genteDeLaNomina, sincronizaConRH } from "@/lib/clockin/fichas-de-rh";
import { maybeNotifyStoreReady } from "@/lib/clockin/notify";
import { isOverlapError, OVERLAP_MESSAGE } from "@/lib/clockin/overlap";
import { attachLunch, minutosHasta, type PayEntry, type LunchRow } from "@/lib/clockin/payroll";
import { COMIDA_SIN_REGRESO, faltaElRegreso, NO_SE_LEYO, sinMarcaDeRevisar } from "@/lib/clockin/comida-abierta";
import { NO_MATCH, visibleStores } from "@/lib/clockin/scope";
import { SIN_TIENDA } from "@/lib/clockin/managerCtx";
import { shiftMinutes, payPeriodDates } from "@/lib/clockin/schedule";
import { faltaLaColumnaDeTienda } from "@/lib/timetracker/fichaje-en-tienda";

export type ReportResult = { ok: true } | { ok: false; message: string };

/**
 * El contexto de gerente de este fichero, que NO es `clockinManagerCtx` (D-237).
 *
 * Era un duplicado con reglas propias, y el duplicado se notó en cuanto la regla de
 * «gerente sin tienda» se puso en el ctx compartido: los informes no pasaban por ahí, así
 * que a un gerente sin tienda la nómina le salía **vacía y muda** — el mismo agujero que la
 * regla venía a tapar, por la puerta de al lado.
 *
 * Se conserva el ctx propio y **no** se sustituye por el compartido, porque no son lo
 * mismo: este lee `role/company_id/store_id` con `.single()` y no contempla al admin del
 * hub (`viaHubAdmin`), que en informes de nómina no entra hoy. Cambiarlo sería mover quién
 * puede ver la nómina, que no es lo que pide esta rama. Lo que sí se copia es **la regla**,
 * con el mismo mensaje, y hay una prueba que exige que ningún ctx de gerente de `actions/`
 * se quede sin ella.
 */
async function mgrCtx() {
  if (!isSupabaseConfigured) return { ok: false as const, message: "Not configured." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, message: "Not signed in." };
  const { data: me } = await supabase.from("profiles").select("role, company_id, store_id").eq("id", user.id).single();
  if (!me || (me.role !== "manager" && me.role !== "owner")) {
    return { ok: false as const, message: "Managers only." };
  }
  if (me.role === "manager" && !me.store_id) {
    return { ok: false as const, message: SIN_TIENDA };
  }
  const meScope: Me = { role: me.role as string, company_id: me.company_id as string, store_id: (me.store_id as string) ?? null };
  return { ok: true as const, supabase, user, companyId: me.company_id as string, role: me.role as string, me: meScope };
}

const DENY_SCOPE = "That employee isn't in your store." as const;
const DENY_LOCKED = "This pay period is signed off and locked. Ask the owner to reopen it." as const;

type Supa = Awaited<ReturnType<typeof createClient>>;
async function audit(
  supabase: Supa,
  companyId: string,
  actorId: string,
  recordId: string,
  action: "insert" | "update" | "delete",
  oldValue: unknown,
  newValue: unknown,
) {
  await supabase.from("audit_log").insert({
    company_id: companyId,
    actor_id: actorId,
    table_name: "time_entries",
    record_id: recordId,
    action,
    old_value: oldValue,
    new_value: newValue,
  });
}

const VARIAS_PAUSAS = "This shift has several punched lunch breaks. Edit them from the shift's log, not here." as const;
const COMIDA_FUERA = "Lunch must be inside the shift." as const;

const COMIDAS_ENCIMADAS = "This lunch overlaps another lunch of the same shift." as const;

type Pausa = { id: string; left: string; returned: string | null; nota: string | null; sinRegreso: boolean };

/** Las pausas de comida de un turno (filas de `exceptions` con `reason = lunch`), abiertas o cerradas. Null si no se leyeron. */
async function pausasDeComida(supabase: Supa, entryId: string): Promise<Pausa[] | null> {
  const { data, error } = await supabase
    .from("exceptions")
    .select("id, left_at, returned_at, note")
    .eq("time_entry_id", entryId)
    .eq("reason", "lunch")
    .not("left_at", "is", null)
    .order("left_at", { ascending: true });
  if (error) return null;
  return (data ?? []).map((r) => {
    const returned = (r.returned_at as string) ?? null, nota = (r.note as string) ?? null;
    return { id: r.id as string, left: r.left_at as string, returned, nota, sinRegreso: faltaElRegreso({ returned_at: returned, note: nota }) };
  });
}

/**
 * Pone la comida fichada del turno en lo que dijo el admin. Es una fila de `exceptions` con
 * `reason = 'lunch'`, la misma forma que la pausa que fichó el propio empleado: de ahí salen las
 * horas, el CSV, el XLSX, los talones y `timetracker.period_hours`. `comida = null` la quita.
 * Con varias pausas no se llama (lo decide quien llama). La fila que ya existe se reutiliza, también si quedó abierta, y
 * pierde la marca de «revisar»: la acaba de revisar un gerente.
 */
async function fijaPausaDeComida(
  supabase: Supa,
  companyId: string,
  employeeId: string,
  entryId: string,
  pausas: { id: string; nota?: string | null }[],
  comida: VentanaComida | null,
): Promise<string | null> {
  if (comida === null) {
    if (!pausas.length) return null;
    const { error } = await supabase.from("exceptions").delete().in("id", pausas.map((p) => p.id));
    return error?.message ?? null;
  }
  if (pausas.length === 1) {
    const { error } = await supabase
      .from("exceptions")
      .update({ left_at: comida.left, returned_at: comida.returned, note: sinMarcaDeRevisar(pausas[0].nota) })
      .eq("id", pausas[0].id);
    return error?.message ?? null;
  }
  // Marcada como resuelta: la corrige un gerente, no es una alerta pendiente para nadie.
  const { error } = await supabase.from("exceptions").insert({
    company_id: companyId,
    employee_id: employeeId,
    time_entry_id: entryId,
    type: "leaving_while_clocked_in",
    reason: "lunch",
    reasons: ["lunch"],
    left_at: comida.left,
    returned_at: comida.returned,
    resolved: true,
  });
  return error?.message ?? null;
}

/**
 * Manager corrects an existing punch. Records the before/after in audit_log.
 * La comida: `lunchStart`/`lunchEnd` (hora de Chicago, los dos o ninguno) la fijan como pausa fichada.
 * Si no llegan (`undefined`), la comida fichada no se toca y `lunch` son minutos (turnos viejos).
 * Un almuerzo sin regreso es el que se corrige (los demás del turno se quedan como están). Para cerrar el turno hay que
 * decir cuándo terminó, o que no lo hubo (`sinComida`).
 */
export async function editEntry(input: {
  id: string;
  clockIn: string; // datetime-local (Central)
  clockOut: string | null;
  lunch: number;
  lunchStart?: string | null;
  lunchEnd?: string | null;
  sinComida?: boolean;
  note?: string;
}): Promise<ReportResult> {
  const corte = await corteDeCapacitacion();
  if (corte) return corte;
  const ctx = await mgrCtx();
  if (!ctx.ok) return ctx;
  const { data: old } = await ctx.supabase
    .from("time_entries")
    .select("id, clock_in_at, clock_out_at, lunch_minutes, employee_id")
    .eq("id", input.id)
    .single();
  if (!old) return { ok: false, message: "Entry not found." };
  if (!(await canManageEmployee(ctx.supabase, ctx.me, old.employee_id))) return { ok: false, message: DENY_SCOPE };
  if (await isPeriodLocked(ctx.supabase, ctx.companyId, periodStartOf(old.clock_in_at))) return { ok: false, message: DENY_LOCKED };

  const pausas = await pausasDeComida(ctx.supabase, input.id);
  if (!pausas) return { ok: false, message: NO_SE_LEYO };
  const conHoras = input.lunchStart !== undefined;
  // Lo que se corrige: el almuerzo sin regreso si lo hay; si no, el único que tiene.
  const sinRegreso = pausas.filter((p) => p.sinRegreso);
  const corrige = sinRegreso.length ? sinRegreso : pausas;
  if (conHoras && corrige.length > 1) return { ok: false, message: VARIAS_PAUSAS };
  const turno = validaTurno(
    { clockIn: input.clockIn, clockOut: input.clockOut, lunchStart: input.lunchStart ?? null, lunchEnd: input.lunchEnd ?? null },
    { exigeSalida: false },
  );
  if (!turno.ok) return { ok: false, message: turno.error };
  // El periodo NUEVO tampoco puede estar cerrado: si no, se movía un turno a una quincena ya firmada (auditoría 2026-12-14, #8).
  if (await isPeriodLocked(ctx.supabase, ctx.companyId, periodStartOf(turno.clockInAt))) return { ok: false, message: DENY_LOCKED };
  const dicha = conHoras && (!!turno.comida || !!input.sinComida || !sinRegreso.length);
  if (!dicha && sinRegreso.length && turno.clockOutAt) return { ok: false, message: COMIDA_SIN_REGRESO };
  // Las pausas que se quedan como están tienen que seguir dentro del turno corregido, y no pisar la que se corrige.
  const quedan = dicha ? pausas.filter((p) => !corrige.includes(p)) : pausas;
  const cerradas = quedan.flatMap((p) => (p.returned ? [{ left: p.left, returned: p.returned }] : []));
  const fuera = quedan.some(
    (p) => Date.parse(p.left) < Date.parse(turno.clockInAt) || (turno.clockOutAt !== null && Date.parse(p.returned ?? p.left) > Date.parse(turno.clockOutAt)),
  );
  if (fuera) return { ok: false, message: COMIDA_FUERA };
  const nueva = dicha ? turno.comida : null;
  if (nueva && cerradas.some((p) => Date.parse(p.left) < Date.parse(nueva.returned) && Date.parse(nueva.left) < Date.parse(p.returned))) {
    return { ok: false, message: COMIDAS_ENCIMADAS };
  }

  const ventanasAntes = pausas.map((p) => ({ left: p.left, returned: p.returned }));
  const ventanasDespues = nueva ? [...cerradas, nueva] : dicha ? cerradas : ventanasAntes;
  const comidaMin = conHoras || pausas.length ? minutosDeVentanas(nueva ? [...cerradas, nueva] : cerradas) : input.lunch;
  const nota = sinMarcaDeRevisar(input.note);
  const patch = {
    clock_in_at: turno.clockInAt,
    clock_out_at: turno.clockOutAt,
    lunch_minutes: comidaMin,
    status: turno.clockOutAt ? ("edited" as const) : ("open" as const),
    edited_at: new Date().toISOString(),
    edited_by: ctx.user.id,
    edit_note: nota,
  };
  const { error } = await ctx.supabase.from("time_entries").update(patch).eq("id", input.id);
  // 085: mover un fichaje encima de otro ya registrado lo rechaza la base. Es por donde
  // entró el caso de Patricia —19 minutos manuales dentro de su jornada real— así que
  // conviene que diga qué pasa y no un mensaje de Postgres sobre una restricción.
  if (error) return { ok: false, message: isOverlapError(error) ? OVERLAP_MESSAGE : error.message };
  if (dicha) {
    const fallo = await fijaPausaDeComida(ctx.supabase, ctx.companyId, old.employee_id, input.id, corrige, turno.comida);
    if (fallo) return { ok: false, message: `The shift was saved, but its lunch was not: ${fallo}` };
  }
  await audit(
    ctx.supabase,
    ctx.companyId,
    ctx.user.id,
    input.id,
    "update",
    { clock_in_at: old.clock_in_at, clock_out_at: old.clock_out_at, lunch_minutes: old.lunch_minutes, lunch_windows: ventanasAntes },
    { clock_in_at: turno.clockInAt, clock_out_at: turno.clockOutAt, lunch_minutes: comidaMin, lunch_windows: ventanasDespues, note: nota },
  );
  return { ok: true };
}

/** Manager adds a missing punch (a whole shift) for an employee. La comida, como en editEntry. */
export async function addEntry(input: {
  employeeId: string;
  clockIn: string;
  clockOut: string;
  lunch: number;
  lunchStart?: string | null;
  lunchEnd?: string | null;
  note?: string;
}): Promise<ReportResult> {
  const corte = await corteDeCapacitacion();
  if (corte) return corte;
  const ctx = await mgrCtx();
  if (!ctx.ok) return ctx;
  if (!(await canManageEmployee(ctx.supabase, ctx.me, input.employeeId))) return { ok: false, message: DENY_SCOPE };
  const conHoras = input.lunchStart !== undefined;
  const turno = validaTurno(
    { clockIn: input.clockIn, clockOut: input.clockOut, lunchStart: input.lunchStart ?? null, lunchEnd: input.lunchEnd ?? null },
    { exigeSalida: true },
  );
  if (!turno.ok) return { ok: false, message: turno.error };
  if (await isPeriodLocked(ctx.supabase, ctx.companyId, periodStartOf(turno.clockInAt))) return { ok: false, message: DENY_LOCKED };
  const comidaMin = conHoras ? turno.comidaMin : input.lunch;
  const { data: entry, error } = await ctx.supabase
    .from("time_entries")
    .insert({
      company_id: ctx.companyId,
      employee_id: input.employeeId,
      clock_in_at: turno.clockInAt,
      clock_out_at: turno.clockOutAt,
      lunch_minutes: comidaMin,
      status: "closed",
      manual: true,
      edited_at: new Date().toISOString(),
      edited_by: ctx.user.id,
      edit_note: input.note ?? null,
    })
    .select("id")
    .single();
  if (error || !entry) return { ok: false, message: error?.message ?? "Could not add entry." };
  if (conHoras && turno.comida) {
    const fallo = await fijaPausaDeComida(ctx.supabase, ctx.companyId, input.employeeId, entry.id, [], turno.comida);
    if (fallo) {
      // Sin su comida el turno no se da de alta: se deshace, para no dejar un turno a medias.
      await ctx.supabase.from("time_entries").delete().eq("id", entry.id);
      return { ok: false, message: fallo };
    }
  }
  await audit(ctx.supabase, ctx.companyId, ctx.user.id, entry.id, "insert", null, {
    clock_in_at: turno.clockInAt,
    clock_out_at: turno.clockOutAt,
    lunch_minutes: comidaMin,
    lunch_windows: conHoras && turno.comida ? [turno.comida] : [],
    manual: true,
    note: input.note ?? null,
  });
  return { ok: true };
}

/** Manager removes an erroneous punch (hard delete; the snapshot lives in audit_log). */
export async function deleteEntry(id: string): Promise<ReportResult> {
  const corte = await corteDeCapacitacion();
  if (corte) return corte;
  const ctx = await mgrCtx();
  if (!ctx.ok) return ctx;
  const { data: old } = await ctx.supabase
    .from("time_entries")
    .select("id, clock_in_at, clock_out_at, lunch_minutes, employee_id")
    .eq("id", id)
    .single();
  if (!old) return { ok: false, message: "Entry not found." };
  if (!(await canManageEmployee(ctx.supabase, ctx.me, old.employee_id))) return { ok: false, message: DENY_SCOPE };
  if (await isPeriodLocked(ctx.supabase, ctx.companyId, periodStartOf(old.clock_in_at))) return { ok: false, message: DENY_LOCKED };
  const { error } = await ctx.supabase.from("time_entries").delete().eq("id", id);
  if (error) return { ok: false, message: error.message };
  await audit(ctx.supabase, ctx.companyId, ctx.user.id, id, "delete", old, null);
  return { ok: true };
}

/** Manager approves one employee's timesheet for the week (Monday period_start). */
export async function approveTimesheet(input: {
  employeeId: string;
  periodStart: string;
  note?: string;
}): Promise<ReportResult> {
  const corte = await corteDeCapacitacion();
  if (corte) return corte;
  const ctx = await mgrCtx();
  if (!ctx.ok) return ctx;
  if (!(await canManageEmployee(ctx.supabase, ctx.me, input.employeeId))) return { ok: false, message: DENY_SCOPE };
  if (await isPeriodLocked(ctx.supabase, ctx.companyId, input.periodStart)) return { ok: false, message: DENY_LOCKED };
  const { error } = await ctx.supabase.from("timesheet_approvals").upsert(
    {
      company_id: ctx.companyId,
      employee_id: input.employeeId,
      period_start: input.periodStart,
      approved_by: ctx.user.id,
      approved_at: new Date().toISOString(),
      note: input.note ?? null,
    },
    { onConflict: "employee_id,period_start" },
  );
  if (error) return { ok: false, message: error.message };

  // If this was the last pending timesheet for the store, tell the owner it's ready.
  try {
    const emp = await personaDeMiEquipo(ctx.supabase, input.employeeId);
    await maybeNotifyStoreReady(ctx.companyId, emp?.store_id ?? null, input.periodStart);
  } catch {
    /* notification is best-effort — never block the approval */
  }
  return { ok: true };
}

export async function unapproveTimesheet(input: { employeeId: string; periodStart: string }): Promise<ReportResult> {
  const corte = await corteDeCapacitacion();
  if (corte) return corte;
  const ctx = await mgrCtx();
  if (!ctx.ok) return ctx;
  if (!(await canManageEmployee(ctx.supabase, ctx.me, input.employeeId))) return { ok: false, message: DENY_SCOPE };
  // Can't un-approve a signed-off period — that's the whole point of the lock.
  if (await isPeriodLocked(ctx.supabase, ctx.companyId, input.periodStart)) return { ok: false, message: DENY_LOCKED };
  const { error } = await ctx.supabase
    .from("timesheet_approvals")
    .delete()
    .eq("employee_id", input.employeeId)
    .eq("period_start", input.periodStart);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

/** Owner signs off the whole period after reviewing totals (2nd protection layer). */
export async function ownerSignoff(input: { periodStart: string }): Promise<ReportResult> {
  const corte = await corteDeCapacitacion();
  if (corte) return corte;
  const ctx = await mgrCtx();
  if (!ctx.ok) return ctx;
  if (ctx.role !== "owner") return { ok: false, message: "Only the owner can sign off." };
  const { error } = await ctx.supabase.from("pay_period_signoffs").upsert(
    {
      company_id: ctx.companyId,
      period_start: input.periodStart,
      owner_approved_by: ctx.user.id,
      owner_approved_at: new Date().toISOString(),
    },
    { onConflict: "company_id,period_start" },
  );
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function revokeSignoff(input: { periodStart: string }): Promise<ReportResult> {
  const corte = await corteDeCapacitacion();
  if (corte) return corte;
  const ctx = await mgrCtx();
  if (!ctx.ok) return ctx;
  if (ctx.role !== "owner") return { ok: false, message: "Only the owner can undo a sign-off." };
  const { error } = await ctx.supabase
    .from("pay_period_signoffs")
    .delete()
    .eq("company_id", ctx.companyId)
    .eq("period_start", input.periodStart);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

/**
 * Un periodo de nómina entero, para la pantalla de Payroll de Time Tracker (D-117).
 *
 * La pantalla de fichaje calculaba todo esto dentro del componente de servidor. Al mudarla
 * hacía falta que lo mismo se pudiera pedir desde el cliente, así que la consulta se movió
 * aquí tal cual — mismas tablas, mismo alcance, mismo periodo viernes→jueves.
 *
 * Devuelve los fichajes CRUDOS y no los totales. El cálculo (comida, extras, turnos abiertos)
 * vive en `lib/clockin/payroll.ts`, que es puro y corre igual en el cliente; sumarlo aquí
 * habría creado una segunda aritmética de nómina, y dos nóminas que no cuadran son peor que
 * una sola pantalla fea.
 */
export async function getPayrollPeriod(periodStart: string): Promise<
  | {
      ok: true;
      signedOff: boolean;
      isOwner: boolean;
      approved: string[];
      people: { id: string; name: string; store: string | null; scheduledMin: number; remote: boolean }[];
      stores: { key: string; name: string }[];
      entries: PayEntry[];
    }
  | { ok: false; message: string }
> {
  if (LOCAL_MODE) return demoPayrollPeriod(periodStart);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart)) return { ok: false, message: "Bad period." };
  const ctx = await mgrCtx();
  if (!ctx.ok) return ctx;
  const { supabase, me } = ctx;

  const startUtc = centralWallToUtc(`${periodStart}T00:00`);
  const endUtc = new Date(new Date(startUtc).getTime() + 7 * 86400000).toISOString();
  const periodEnd = new Date(new Date(`${periodStart}T12:00:00Z`).getTime() + 6 * 86400000)
    .toISOString().slice(0, 10);

  // Mismo alcance que la pantalla vieja: un gerente con tienda ve su cuadrilla, y el dueño
  // no aparece en la nómina de un gerente.
  // Una sola regla de alcance para toda la app (D-127): su tienda más las concedidas (358 la aplica).
  const suyas = visibleStores(me.role, me.store_id, me.extra_store_ids);
  // D-1217: primero se ponen las fichas al día con RH (solo el dueño, que es quien lleva la nómina); luego, quién sale
  // esa semana lo decide la fecha de salida de RH, no el «activo» de Time Tracker.
  const rh = me.role === "owner" ? await sincronizaConRH(me.company_id) : await fechasDeRH();
  const people = genteDeLaNomina(delEquipo(await perfilesDeMiEquipo(supabase), {
    companyId: me.company_id,
    tiendas: suyas,
    soloActivos: false,
    sinDuenos: me.role !== "owner",
  }), rh, periodStart);
  const allowedIds = (people ?? []).map((p) => p.id as string);
  const inIds = allowedIds.length ? allowedIds : NO_MATCH;

  // El tipo de trabajador vive en el OTRO esquema (timetracker.employee_settings): fichaje no
  // tiene ese concepto. Se pide aquí para poder marcar en el parte a quien cobra por lo
  // cronometrado, que en una nómina de asistencia es justo lo que hay que mirar dos veces.
  // La tienda de cada fichaje (350). Si la base aún no tiene la columna, se lee sin ella (ver abajo).
  const fichajesDelPeriodo = (columnas: string) => supabase
    .from("time_entries")
    .select(columnas)
    .in("employee_id", inIds)
    .gte("clock_in_at", startUtc)
    .lt("clock_in_at", endUtc)
    .order("clock_in_at", { ascending: true });
  const [{ data: entryRowsCon, error: errorFichajes }, { data: lunchRows, error: errorComidas }, { data: approvals }, { data: signoff }, { data: siteRows }, { data: schedRows }, { data: tipos }] =
    await Promise.all([
      fichajesDelPeriodo("id, employee_id, clock_in_at, clock_out_at, lunch_minutes, status, manual, edit_note, work_store_id"),
      supabase
        .from("exceptions")
        .select("time_entry_id, left_at, returned_at, note")
        .eq("reason", "lunch")
        .in("employee_id", inIds)
        .gte("left_at", startUtc)
        .lt("left_at", endUtc),
      supabase.from("timesheet_approvals").select("employee_id").eq("period_start", periodStart),
      supabase.from("pay_period_signoffs").select("owner_approved_at").eq("period_start", periodStart).maybeSingle(),
      supabase.from("job_sites").select("id, name").eq("company_id", me.company_id),
      supabase
        .from("scheduled_shifts")
        .select("employee_id, start_time, end_time, lunch_minutes")
        .in("employee_id", inIds)
        .gte("shift_date", periodStart)
        .lte("shift_date", periodEnd),
      supabase.schema("timetracker").from("employee_settings").select("id, worker_type"),
    ]);

  // 350 sin aplicar: sin la columna, los fichajes se leen como antes (sin tienda).
  const leidos = faltaLaColumnaDeTienda(errorFichajes)
    ? await fichajesDelPeriodo("id, employee_id, clock_in_at, clock_out_at, lunch_minutes, status, manual, edit_note")
    : { data: entryRowsCon, error: errorFichajes };
  // Sin los almuerzos el total saldría de más, y sin los fichajes, vacío: se dice, no se enseña.
  if (leidos.error || errorComidas) return { ok: false, message: NO_SE_LEYO };
  const entryRows = leidos.data;

  const esRemoto = new Map((tipos ?? []).map((t) => [t.id as string, (t.worker_type as string) !== "inhouse"]));

  const schedMin = new Map<string, number>();
  for (const s of schedRows ?? []) {
    const mins = shiftMinutes(s.start_time as string, s.end_time as string, (s.lunch_minutes as number) ?? 0);
    schedMin.set(s.employee_id as string, (schedMin.get(s.employee_id as string) ?? 0) + mins);
  }

  return {
    ok: true,
    signedOff: !!signoff,
    isOwner: me.role === "owner",
    approved: (approvals ?? []).map((a) => a.employee_id as string),
    people: (people ?? []).map((p) => ({
      id: p.id as string,
      name: (p.full_name as string) ?? "—",
      store: (p.store_id as string) ?? null,
      scheduledMin: schedMin.get(p.id as string) ?? 0,
      remote: esRemoto.get(p.id as string) ?? false,
    })),
    stores: (siteRows ?? []).map((s) => ({ key: s.id as string, name: s.name as string })),
    entries: attachLunch((entryRows ?? []) as unknown as PayEntry[], (lunchRows ?? []) as LunchRow[]),
  };
}

/**
 * La semana de UNA persona: sus fichajes, sus descansos y sus totales (D-135).
 *
 * Es lo último que quedaba de "Today's Crew": el detalle por persona y por día. Va dentro de
 * Empleados —se abre desde su fila— porque es exactamente la pregunta que uno se hace mirando
 * esa lista: *¿y esta persona qué hizo esta semana?* Tenerlo en otra pantalla obligaba a
 * apuntarse el nombre, salir y buscarlo.
 *
 * `canManageEmployee` decide, no la pantalla: un gerente de tienda no puede abrir el detalle de
 * alguien de otra tienda ni pidiéndolo a mano. La lista ya está acotada, pero una acción que se
 * fía de que la lista venga acotada es una acción sin permiso.
 */
export async function getEmployeeWeek(employeeId: string, periodStart?: string): Promise<
  | {
      ok: true;
      period: string[];
      punches: { id: string; clockInAt: string; clockOutAt: string | null; minutes: number; onSite: boolean | null; manual: boolean }[];
      breaks: { id: string; reason: string; leftAt: string; returnedAt: string | null; minutes: number }[];
      totalMin: number;
      lunchMin: number;
      outMin: number;
    }
  | { ok: false; message: string }
> {
  if (LOCAL_MODE) return demoEmployeeWeek(employeeId, periodStart);
  const ctx = await mgrCtx();
  if (!ctx.ok) return ctx;
  if (!(await canManageEmployee(ctx.supabase, ctx.me, employeeId))) {
    return { ok: false, message: "That employee isn't in your store." };
  }

  const base = periodStart && /^\d{4}-\d{2}-\d{2}$/.test(periodStart)
    ? new Date(`${periodStart}T12:00:00Z`)
    : new Date();
  const period = payPeriodDates(base);
  const desde = centralWallToUtc(`${period[0]}T00:00`);
  const hasta = new Date(new Date(desde).getTime() + 7 * 86400000).toISOString();

  const [{ data: entries, error: errorFichajes }, { data: leaves, error: errorPausas }] = await Promise.all([
    ctx.supabase
      .from("time_entries")
      .select("id, clock_in_at, clock_out_at, lunch_minutes, clock_in_in_radius, manual")
      .eq("employee_id", employeeId)
      .gte("clock_in_at", desde)
      .lt("clock_in_at", hasta)
      .order("clock_in_at"),
    ctx.supabase
      .from("exceptions")
      .select("id, time_entry_id, reason, left_at, returned_at")
      .eq("employee_id", employeeId)
      .eq("type", "leaving_while_clocked_in")
      .gte("left_at", desde)
      .lt("left_at", hasta)
      .order("left_at"),
  ]);

  if (errorFichajes || errorPausas) return { ok: false, message: NO_SE_LEYO };

  const mins = (a: string, b: string | null) => {
    // Uno abierto cuenta hasta AHORA. En un detalle que se mira a media jornada, enseñar cero
    // mientras alguien está dentro es el dato que menos ayuda.
    const fin = b ? Date.parse(b) : Date.now();
    return Math.max(0, Math.round((fin - Date.parse(a)) / 60000));
  };

  // La misma cuenta que Nómina (`payroll.ts`): el almuerzo fichado manda sobre `lunch_minutes`.
  const fichajes = attachLunch(
    (entries ?? []) as unknown as (PayEntry & { clock_in_in_radius: boolean | null })[],
    (leaves ?? []).filter((b) => b.reason === "lunch") as unknown as LunchRow[],
  );
  const ahora = Date.now();
  const punches = fichajes.map((e) => ({
    id: e.id as string,
    clockInAt: e.clock_in_at as string,
    clockOutAt: (e.clock_out_at as string) ?? null,
    minutes: Math.round(minutosHasta(e, ahora)),
    onSite: (e.clock_in_in_radius as boolean) ?? null,
    manual: !!e.manual,
  }));
  const breaks = (leaves ?? []).map((b) => ({
    id: b.id as string,
    reason: (b.reason as string) ?? "other",
    leftAt: b.left_at as string,
    returnedAt: (b.returned_at as string) ?? null,
    minutes: mins(b.left_at as string, (b.returned_at as string) ?? null),
  }));

  return {
    ok: true,
    period,
    punches,
    breaks,
    totalMin: Math.round(fichajes.reduce((a, e) => a + minutosHasta(e, ahora), 0)),
    lunchMin: breaks.filter((b) => b.reason === "lunch").reduce((a, b) => a + b.minutes, 0),
    outMin: breaks.filter((b) => b.reason !== "lunch").reduce((a, b) => a + b.minutes, 0),
  };
}

"use server";

import { corteDeCapacitacion } from "@/lib/timetracker/capacitacion-servidor";
import { createClient, isSupabaseConfigured } from "@/lib/clockin/supabase/server";
import { pushToManagers, pushToUser } from "@/lib/clockin/notify";
import { clockinManagerCtx } from "@/lib/clockin/managerCtx";
import { NO_MATCH, storeScope } from "@/lib/clockin/scope";
import { perfilesDeMiEquipo } from "@/lib/clockin/equipo";
import { demoCalendarioDeAusencias, demoPendientesDeBandeja } from "./demo-local";

const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

export type TimeOffResult = { ok: true } | { ok: false; message: string };

const TYPES = ["vacation", "sick", "schedule_change", "shift_swap"];

async function authed() {
  if (!isSupabaseConfigured) return { ok: false as const, message: "Not configured." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, message: "Not signed in." };
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, company_id, full_name")
    .eq("id", user.id)
    .single();
  if (!profile) return { ok: false as const, message: "No profile." };
  return { ok: true as const, supabase, user, profile };
}

export async function submitTimeOff(input: {
  type: string;
  startDate: string;
  endDate: string;
  note?: string;
}): Promise<TimeOffResult> {
  const corte = await corteDeCapacitacion();
  if (corte) return corte;
  const ctx = await authed();
  if (!ctx.ok) return ctx;
  if (!TYPES.includes(input.type)) return { ok: false, message: "Invalid type." };
  if (!input.startDate || !input.endDate) return { ok: false, message: "Pick start and end dates." };
  if (input.endDate < input.startDate) return { ok: false, message: "End date is before start date." };

  const { error } = await ctx.supabase.from("time_off_requests").insert({
    company_id: ctx.profile.company_id,
    employee_id: ctx.user.id,
    type: input.type,
    start_date: input.startDate,
    end_date: input.endDate,
    note: input.note ?? null,
  });
  if (error) return { ok: false, message: error.message };
  // Notify the managers that a request came in.
  await pushToManagers(ctx.profile.company_id, "mgr_timeoff_request", { name: ctx.profile.full_name }, "/timetracker/team-requests");
  return { ok: true };
}

export async function reviewTimeOff(input: {
  id: string;
  decision: "approved" | "denied";
  comment?: string;
}): Promise<TimeOffResult> {
  const corte = await corteDeCapacitacion();
  if (corte) return corte;
  // Modo demo: no hay base; se contesta bien y no se escribe nada.
  if (LOCAL_MODE) return { ok: true };
  if (input.decision !== "approved" && input.decision !== "denied") return { ok: false, message: "Invalid decision." };
  // Auditoría 2026-12-14 (F-95cc04f187): la misma puerta y el mismo alcance que la bandeja (`getPendingForInbox`):
  // solo solicitudes PENDIENTES, de gente de mis tiendas, y nunca la mía.
  const ctx = await clockinManagerCtx();
  if (!ctx.ok) return ctx;
  const { ids } = await storeScope(ctx.supabase, ctx.companyId, ctx.role, ctx.storeId, ctx.me.extra_store_ids);
  let q = ctx.supabase
    .from("time_off_requests")
    .update({
      status: input.decision,
      manager_comment: input.comment ?? null,
      reviewed_by: ctx.user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", input.id)
    .eq("status", "pending")
    .neq("employee_id", ctx.user.id);
  if (ids) q = q.in("employee_id", ids.length ? ids : NO_MATCH);
  const { data: updated, error } = await q.select("employee_id, company_id").maybeSingle();
  if (error) return { ok: false, message: error.message };
  if (!updated) {
    return { ok: false, message: "This request can't be decided here: it was already decided, it is your own, or it is outside your stores." };
  }
  // Notify the employee of the decision.
  if (updated) {
    await pushToUser(
      updated.employee_id,
      updated.company_id,
      input.decision === "approved" ? "timeoff_approved" : "timeoff_denied",
    );
  }
  return { ok: true };
}

/**
 * Las dos colas de fichaje que un gerente tiene pendientes, para la bandeja única
 * (`/timetracker/inbox`, fusión de vistas #2).
 *
 * Vive aquí y no en la pantalla porque el alcance por tienda ya está resuelto en
 * `clockinManagerCtx` + `storeScope`: un gerente con tienda ve su cuadrilla y nadie más.
 * Reescribir ese filtro en la bandeja sería la segunda copia de una regla de permisos, y
 * la segunda copia es la que se queda vieja.
 */
export async function getPendingForInbox(): Promise<
  | {
      ok: true;
      timeOff: {
        id: string; employee_id: string; nombre: string; type: string;
        start_date: string; end_date: string; note: string | null; created_at?: string | null;
      }[];
      exceptions: {
        id: string; employee_id: string; nombre: string; type: string;
        reason: string | null; note: string | null; created_at: string; left_at: string | null;
      }[];
    }
  | { ok: false; message: string }
> {
  if (LOCAL_MODE) return demoPendientesDeBandeja();
  const ctx = await clockinManagerCtx();
  if (!ctx.ok) return ctx;

  const { ids } = await storeScope(ctx.supabase, ctx.companyId, ctx.role, ctx.storeId, ctx.me.extra_store_ids);

  let offQ = ctx.supabase
    .from("time_off_requests")
    .select("id, employee_id, type, start_date, end_date, note, created_at")
    .eq("status", "pending")
    .order("start_date");
  let excQ = ctx.supabase
    .from("exceptions")
    .select("id, employee_id, type, reason, note, created_at, left_at")
    .eq("resolved", false)
    .order("created_at", { ascending: false });
  // `ids` null = sin acotar (el dueño); `[]` = nadie. Las dos cosas quedan bien: medido que
  // nuestro PostgREST devuelve vacío con `in.()`, así que la lista vacía YA filtraba y aquí
  // nunca se vieron las ausencias de toda la compañía. El centinela se pone porque los otros
  // cinco sitios del módulo lo ponen, y seis formas iguales valen más que cinco y una
  // distinta (D-238).
  if (ids) {
    const inIds = ids.length ? ids : NO_MATCH;
    offQ = offQ.in("employee_id", inIds);
    excQ = excQ.in("employee_id", inIds);
  }

  const [{ data: off }, { data: exc }, equipo] = await Promise.all([
    offQ,
    excQ,
    perfilesDeMiEquipo(ctx.supabase),
  ]);

  type Named = { employee_id: string };
  const nombre = new Map(equipo.map((p) => [p.id, p.full_name ?? "—"]));
  const conNombre = <T extends Named>(rows: T[] | null) =>
    (rows ?? []).map((r) => ({ ...r, nombre: nombre.get(r.employee_id) ?? "—" }));
  return {
    ok: true,
    timeOff: conNombre((off ?? []) as never),
    exceptions: conNombre((exc ?? []) as never),
  };
}

/**
 * Las ausencias que caen en un rango de fechas, para el calendario de «quién falta» de la bandeja
 * (D-1155, ayuda de Roberto, 24 nov 2026).
 *
 * Solo lectura, y con la misma puerta que `getPendingForInbox`: `clockinManagerCtx` decide quién
 * entra y `storeScope` acota a la cuadrilla con el mismo `extra_store_ids`. No hay una regla nueva
 * aquí: si cambia quién ve las ausencias, cambia en un solo sitio y las dos funciones lo siguen.
 *
 * Desde calendario-permisos (Roberto, 2 dic 2026, «ver las faltas de diciembre») devuelve los cuatro tipos
 * (vacaciones, enfermedad, cambio de horario, intercambio de turno) y los estados aprobada, pendiente y denegada, con
 * el grupo (rol del hub) y la tienda de cada persona para los filtros. Qué se enseña lo decide el calendario: las
 * denegadas van ocultas por defecto. Las canceladas no salen nunca.
 */
export type FilaDelCalendario = {
  id: string; employee_id: string; nombre: string; type: string; start_date: string; end_date: string; status: string;
  note: string | null; manager_comment: string | null; grupo: string | null; tienda: string | null;
};

export async function getCalendarioDeAusencias(desde: string, hasta: string): Promise<
  | { ok: true; ausencias: FilaDelCalendario[] }
  | { ok: false; message: string }
> {
  const FECHA = /^\d{4}-\d{2}-\d{2}$/;
  if (!FECHA.test(desde) || !FECHA.test(hasta) || hasta < desde) return { ok: false, message: "Invalid range." };
  if (LOCAL_MODE) return demoCalendarioDeAusencias(desde, hasta);
  const ctx = await clockinManagerCtx();
  if (!ctx.ok) return ctx;

  const { ids } = await storeScope(ctx.supabase, ctx.companyId, ctx.role, ctx.storeId, ctx.me.extra_store_ids);

  let q = ctx.supabase
    .from("time_off_requests")
    .select("id, employee_id, type, start_date, end_date, status, note, manager_comment")
    .in("type", TYPES)
    .in("status", ["approved", "pending", "denied"])
    // Cualquier solicitud que toque el rango: empieza antes del final y acaba después del principio.
    .lte("start_date", hasta)
    .gte("end_date", desde);
  // Mismo criterio que getPendingForInbox: `null` = sin acotar, `[]` = nadie (centinela NO_MATCH).
  if (ids) q = q.in("employee_id", ids.length ? ids : NO_MATCH);
  const { data: off, error } = await q;
  if (error) return { ok: false, message: error.message };

  const filas = (off ?? []) as {
    id: string; employee_id: string; type: string; start_date: string; end_date: string; status: string;
    note: string | null; manager_comment: string | null;
  }[];
  // Nombre, rol y tienda solo de las personas que salen en el rango, no de toda la compañía.
  const quienes = [...new Set(filas.map((r) => r.employee_id))];
  const persona = new Map<string, { nombre: string; grupo: string | null; tienda: string | null }>();
  if (quienes.length) {
    // De filas que ya acotó la consulta de arriba: la vista pública basta (290) y trae role y store.
    const { data: people } = await ctx.supabase.schema("public").from("perfiles_publicos")
      .select("id, full_name, role, store").in("id", quienes);
    for (const p of (people ?? []) as { id: string; full_name: string | null; role: string | null; store: string | null }[]) {
      persona.set(p.id, { nombre: p.full_name ?? "—", grupo: p.role ?? null, tienda: p.store ?? null });
    }
  }
  return {
    ok: true,
    ausencias: filas.map((r) => {
      const p = persona.get(r.employee_id);
      return {
        id: r.id,
        employee_id: r.employee_id,
        nombre: p?.nombre ?? "—",
        type: r.type,
        start_date: r.start_date,
        end_date: r.end_date,
        status: r.status,
        note: r.note ?? null,
        manager_comment: r.manager_comment ?? null,
        grupo: p?.grupo ?? null,
        tienda: p?.tienda ?? null,
      };
    }),
  };
}

/**
 * Las solicitudes de tiempo libre ya decididas (aprobadas o denegadas), para la bandeja del gerente.
 *
 * Hallazgo (2 dic 2026, junta con Roberto): `getPendingForInbox` solo trae pendientes, y el historial de Auditoría
 * solo lee `timetracker.requests` (horas), no `clockin.time_off_requests`. En cuanto un gerente aprobaba un tiempo
 * libre —el de Roberto, 11–14 dic, lo aprobó él mismo a las cinco horas— la fila desaparecía de todas las listas y
 * solo quedaba en el calendario, en el mes que toca. Misma puerta y mismo alcance que `getPendingForInbox`.
 */
export async function getDecidedTimeOff(): Promise<
  | {
      ok: true;
      rows: {
        id: string; nombre: string; type: string; start_date: string; end_date: string;
        status: string; note: string | null; manager_comment: string | null; reviewed_at: string | null;
      }[];
    }
  | { ok: false; message: string }
> {
  // Modo demo (sin base): una fila de muestra para ver la tabla en local.
  if (LOCAL_MODE) {
    return { ok: true, rows: [{ id: "demo-off-1", nombre: "Carla Cajera", type: "vacation", start_date: "2026-12-11",
      end_date: "2026-12-14", status: "approved", note: "Viaje", manager_comment: null, reviewed_at: "2026-11-24T21:02:46Z" }] };
  }
  const ctx = await clockinManagerCtx();
  if (!ctx.ok) return ctx;
  const { ids } = await storeScope(ctx.supabase, ctx.companyId, ctx.role, ctx.storeId, ctx.me.extra_store_ids);
  let q = ctx.supabase
    .from("time_off_requests")
    .select("id, employee_id, type, start_date, end_date, status, note, manager_comment, reviewed_at")
    .in("status", ["approved", "denied"])
    .order("reviewed_at", { ascending: false, nullsFirst: false })
    .limit(40);
  if (ids) q = q.in("employee_id", ids.length ? ids : NO_MATCH);
  const { data, error } = await q;
  if (error) return { ok: false, message: error.message };
  const filas = (data ?? []) as {
    id: string; employee_id: string; type: string; start_date: string; end_date: string;
    status: string; note: string | null; manager_comment: string | null; reviewed_at: string | null;
  }[];
  const quienes = [...new Set(filas.map((r) => r.employee_id))];
  const nombre = new Map<string, string>();
  if (quienes.length) {
    const { data: people } = await ctx.supabase.schema("public").from("perfiles_publicos").select("id, full_name").in("id", quienes);
    for (const p of (people ?? []) as { id: string; full_name: string | null }[]) nombre.set(p.id, p.full_name ?? "—");
  }
  return {
    ok: true,
    rows: filas.map(({ employee_id, ...r }) => ({ ...r, nombre: nombre.get(employee_id) ?? "—" })),
  };
}

/**
 * Mis propias solicitudes de tiempo libre, para "My Requests" de Time Tracker.
 *
 * `getPendingForInbox` contesta la pregunta del gerente —qué me falta por aprobar—. Esta
 * contesta la del empleado: qué pedí yo y en qué quedó. Son las dos mitades en que se partió
 * la pantalla de fichaje (D-116), y cada una vive donde ya se hacía lo mismo.
 *
 * Sin alcance por tienda a propósito: aquí no hay a quién acotar, son las de quien pregunta.
 */
export async function getMyTimeOff(): Promise<
  | {
      ok: true;
      rows: {
        id: string; type: string; start_date: string; end_date: string;
        note: string | null; status: string; manager_comment: string | null;
      }[];
    }
  | { ok: false; message: string }
> {
  const ctx = await authed();
  if (!ctx.ok) return ctx;
  const { data, error } = await ctx.supabase
    .from("time_off_requests")
    .select("id, type, start_date, end_date, note, status, manager_comment")
    .eq("employee_id", ctx.user.id)
    .order("created_at", { ascending: false })
    .limit(60);
  if (error) return { ok: false, message: error.message };
  return {
    ok: true,
    rows: (data ?? []).map((r) => ({
      id: r.id as string,
      type: r.type as string,
      start_date: r.start_date as string,
      end_date: r.end_date as string,
      note: (r.note as string) ?? null,
      status: (r.status as string) ?? "pending",
      manager_comment: (r.manager_comment as string) ?? null,
    })),
  };
}

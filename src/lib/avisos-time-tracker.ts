import type { AvisoRrhh } from "@/lib/notificaciones-todas";

// ============================================================
// Las solicitudes de Time Tracker en el centro de notificaciones (D-NEXT, el dueño: «todo en un solo lugar»).
//
// No hay fila en `clockin.notifications` para una solicitud de tiempo libre ni para una excepción: viven en sus tablas.
// Aquí se convierten en avisos de la lista de RRHH, con un id propio (`tt-…`) para no chocar con los del fichaje. Lo
// «leído» de estos se guarda en el navegador: no hay columna que marcar, y un aviso de solicitud no es un dato del negocio.
// Al leerlo no se aprueba nada: la solicitud sigue en la bandeja de Time Tracker.
// ============================================================

export const PREFIJO_TT = "tt-";
const CLAVE_LEIDOS = "rtg_avisos_tt_leidos_v1";

export const esAvisoDeTimeTracker = (id: string) => id.startsWith(PREFIJO_TT);

type Pendiente = { id: string; nombre: string; type: string; start_date: string; end_date: string; created_at?: string | null };
type Excepcion = { id: string; nombre: string; type: string; created_at: string };
type Mia = { id: string; type: string; start_date: string; end_date: string; status: string; created_at?: string | null };

const TIPO_TL: Record<string, { en: string; es: string }> = {
  vacation: { en: "vacation", es: "vacaciones" },
  sick: { en: "sick leave", es: "enfermedad" },
  schedule_change: { en: "schedule change", es: "cambio de horario" },
  shift_swap: { en: "shift swap", es: "intercambio de turno" },
};
const tipoTL = (t: string, en = false) => (en ? TIPO_TL[t]?.en : TIPO_TL[t]?.es) ?? t;
const rango = (a: string, b: string) => (a === b ? a : `${a} → ${b}`);
// Sin fecha de creación (el demo), la del día pedido, pero nunca en el futuro: un aviso no llega «después de ahora».
const fecha = (iso: string | null | undefined, dia: string) => {
  if (iso) return iso;
  const d = `${dia}T00:00:00.000Z`;
  return d > new Date().toISOString() ? new Date().toISOString() : d;
};

/** Los avisos de Time Tracker. `pendientes` es lo de la bandeja (solo gerentes; null para los demás). */
export function avisosDeTimeTracker(args: {
  pendientes: { timeOff: Pendiente[]; exceptions: Excepcion[] } | null;
  mias: Mia[];
  leidos: ReadonlySet<string>;
}): AvisoRrhh[] {
  const out: AvisoRrhh[] = [];
  for (const p of args.pendientes?.timeOff ?? []) {
    const id = `${PREFIJO_TT}tl-${p.id}`;
    out.push({ id, type: "time_off_pending", read: args.leidos.has(id), created_at: fecha(p.created_at, p.start_date),
      message: `${p.nombre} pide ${tipoTL(p.type)} (${rango(p.start_date, p.end_date)}): por aprobar`,
      messageEn: `${p.nombre} requests ${tipoTL(p.type, true)} (${rango(p.start_date, p.end_date)}): awaiting approval`, link: "/timetracker/team-requests" });
  }
  for (const e of args.pendientes?.exceptions ?? []) {
    const id = `${PREFIJO_TT}ex-${e.id}`;
    out.push({ id, type: "exception_pending", read: args.leidos.has(id), created_at: e.created_at,
      message: `Excepción de fichaje de ${e.nombre} sin resolver`, messageEn: `Unresolved clock-in exception: ${e.nombre}`, link: "/timetracker/team-requests" });
  }
  for (const m of args.mias) {
    if (m.status !== "approved" && m.status !== "denied") continue;
    const id = `${PREFIJO_TT}mia-${m.id}-${m.status}`;
    out.push({ id, type: m.status === "approved" ? "time_off_approved" : "time_off_denied", read: args.leidos.has(id),
      created_at: fecha(m.created_at, m.start_date),
      message: `Tu solicitud de ${tipoTL(m.type)} (${rango(m.start_date, m.end_date)}) fue ${m.status === "approved" ? "aprobada" : "rechazada"}`,
      messageEn: `Your ${tipoTL(m.type, true)} request (${rango(m.start_date, m.end_date)}) was ${m.status === "approved" ? "approved" : "denied"}`,
      link: "/timetracker/requests" });
  }
  return out;
}

export function leidosDeTimeTracker(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try { return new Set(JSON.parse(window.localStorage.getItem(CLAVE_LEIDOS) ?? "[]") as string[]); } catch { return new Set(); }
}

export function guardaLeidosDeTimeTracker(ids: string[]): void {
  if (typeof window === "undefined") return;
  const s = leidosDeTimeTracker();
  for (const id of ids) s.add(id);
  // Solo los últimos 300: lo viejo ya no sale en la lista.
  window.localStorage.setItem(CLAVE_LEIDOS, JSON.stringify([...s].slice(-300)));
}

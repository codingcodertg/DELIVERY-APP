import type { Candidate, Contact, Stage } from "./types";
import { diaEnBrownsville } from "./hora-de-brownsville";
import { esIntento, pestanasDeLlamadas } from "./ya-contactados";

/* ---- Qué sale en el Calendario de Recruiting (2026-12-22) ----
 * El dueño: «cuando ya los llame, significa que no están schedule más […] los que ya se llamaron que no me aparezcan en
 * el calendar». Y sobre reagendar: «el candidato solo vuelve a salir así como ahora si se hace un schedule a una
 * entrevista presencial».
 *
 *   · Llamada (☎): solo si sigue en «Llamadas agendadas» de Llamadas (pestanasDeLlamadas: activo, sin entrevista, sin
 *     desenlace) Y nunca se le ha intentado. Una atrasada que nadie ha hecho se queda.
 *   · Presencial (🤝): siempre que haya `inperson_date`, como antes.
 *
 * Dos diferencias con Llamadas, a propósito:
 *   · cualquier intento, de cualquier fecha, quita la llamada para siempre. Reagendada, en Llamadas vuelve a
 *     «Pendientes» (hay que hacerla) y aquí no;
 *   · quien ya pasó a presencial (con fecha, o en esa etapa) no enseña su llamada, aunque Llamadas aún la liste. */

export type EventoDelCalendario = {
  c: Candidate;
  kind: "phone" | "inperson";
  at: string;
  /** El día de la cita en Brownsville, `YYYY-MM-DD`. */
  dia: string;
};

export function eventosDelCalendario(
  candidatos: readonly Candidate[],
  contactos: readonly Contact[],
  stages: readonly Pick<Stage, "key" | "type">[],
): EventoDelCalendario[] {
  const intentados = new Set(contactos.filter(esIntento).map((k) => k.candidate_id));
  const porLlamar = pestanasDeLlamadas(candidatos, contactos, stages).agendadas
    .map((a) => a.c)
    .filter((c) => !intentados.has(c.id) && !c.inperson_date && c.status !== "inperson");
  const evento = (c: Candidate, kind: EventoDelCalendario["kind"], at: string) => ({ c, kind, at, dia: diaEnBrownsville(at) });
  return [
    ...porLlamar.map((c) => evento(c, "phone", c.phone_date!)),
    ...candidatos.filter((c) => c.inperson_date).map((c) => evento(c, "inperson", c.inperson_date!)),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

/** «Próximas entrevistas»: desde hace un día en adelante, las primeras `cuantas`. */
export function proximasEntrevistas(eventos: readonly EventoDelCalendario[], ahora: Date = new Date(), cuantas = 8): EventoDelCalendario[] {
  const desde = ahora.getTime() - 864e5;
  return eventos.filter((ev) => Date.parse(ev.at) >= desde).slice(0, cuantas);
}

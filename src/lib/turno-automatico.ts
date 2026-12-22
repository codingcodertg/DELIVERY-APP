// ============================================================
// Turno automático del chofer (D-831): empieza al cargar la primera orden, termina con la última entrega.
//
// El dueño: «los drivers quiero que podamos trackear con el GPS pero no están haciendo el clock in; desde que ellos
// pickup la primera carga será como que hagan clock in y los vas a trackear con el GPS hasta la última orden que
// hagan delivered: es el clock out».
//
// El turno (driver_shifts) es lo que enciende el GPS (LocationTracker, D-714), y solo desde la app Android, que es la
// única que reporta con la pantalla apagada. Por eso la regla solo decide en la app nativa: un navegador no abre ni
// cierra turnos automáticos (abriría uno sin GPS, y el teléfono con la app no lo podría rastrear, D-200 G-7).
//
// Un turno abierto a mano con el botón sigue siendo del chofer: la regla no lo cierra. Solo cierra los suyos (nota).
// ============================================================

import { isoInTZ } from "@/lib/utils";

/** La nota con la que nace un turno automático; es lo que lo distingue de uno abierto con el botón. */
export const NOTA_TURNO_AUTOMATICO = "auto: carga";

export interface OrdenParaTurno { assigned_driver: string | null; stage: string; delivery_date?: string | null }
export interface TurnoParaRegla { note: string | null; ended_at: string | null; started_at?: string }

/**
 * ¿Sigue siendo carga de verdad? Una orden «recogida» con fecha de entrega YA PASADA es una que nadie cerró, no algo que el
 * camión lleve hoy. Sin esto, una sola orden olvidada dejaba el turno abierto (y el GPS prendido) noches y fines de semana.
 * Si la entrega se atrasa de verdad, al reprogramarla cambia su fecha y vuelve a contar. Sin `hoy` o sin fecha, cuenta.
 */
export function esCargaVigente(o: { delivery_date?: string | null }, hoy?: string | null): boolean {
  return !hoy || !o.delivery_date || o.delivery_date.slice(0, 10) >= hoy;
}

/**
 * Cuántas órdenes lleva cargadas (en camino) este chofer, por nombre: `assigned_driver` es el nombre, no el id. Con `hoy`
 * (AAAA-MM-DD, día de Texas) no cuentan las olvidadas de días anteriores (`esCargaVigente`).
 */
export function ordenesCargadasDe(ordenes: readonly OrdenParaTurno[], nombre: string | null | undefined, hoy?: string | null): number {
  const n = (nombre ?? "").trim();
  if (!n) return 0;
  return ordenes.filter((o) => (o.assigned_driver ?? "").trim() === n && o.stage === "picked_up" && esCargaVigente(o, hoy)).length;
}

/** Aprobada y todavía sin recoger: la va a llevar hoy. */
const POR_RECOGER = new Set(["approved", "fulfilling", "ready"]);

/**
 * Órdenes de HOY de este chofer que aún no recoge. Mantienen abierto el turno que empezó hoy (no lo abren): el dueño dijo
 * «hasta la ÚLTIMA orden que hagan delivered», y con el camión vacío entre dos viajes todavía no la ha hecho.
 */
export function ordenesPorRecogerDe(ordenes: readonly OrdenParaTurno[], nombre: string | null | undefined, hoy: string): number {
  const n = (nombre ?? "").trim();
  if (!n) return 0;
  return ordenes.filter((o) => (o.assigned_driver ?? "").trim() === n && POR_RECOGER.has(o.stage) && o.delivery_date?.slice(0, 10) === hoy).length;
}

/**
 * ¿Es un turno AUTOMÁTICO que se quedó abierto de un día anterior sin ninguna carga vigente? Ya terminó según la regla
 * (D-831: hasta la última entrega), aunque la página del teléfono, congelada, no lo haya cerrado: no se rastrea.
 * `diaDeInicio` y `hoy` son días de Texas (AAAA-MM-DD). Un turno abierto a mano nunca vence aquí.
 */
export function turnoAutomaticoVencido(x: { note: string | null | undefined; diaDeInicio: string; hoy: string; cargasVigentes: number }): boolean {
  return x.note === NOTA_TURNO_AUTOMATICO && x.diaDeInicio < x.hoy && x.cargasVigentes === 0;
}

/**
 * Qué toca hacer con el turno de este chofer ahora mismo.
 *  · «abrir»: lleva algo cargado y no tiene turno abierto.
 *  · «cerrar»: no lleva nada cargado, no le queda nada de hoy por recoger, y su turno abierto es automático. Lo que falta
 *    por recoger solo sostiene un turno que empezó HOY: uno de ayer se cierra, y la primera carga de hoy abre el suyo.
 *  · null: nada (fuera de la app nativa, turno manual, o ya está como debe).
 *
 * `cargado: false` = las órdenes aún no llegaron del servidor: no se decide nada. Los turnos pueden llegar antes que las
 * órdenes, y con la lista vacía la regla cerraba el turno y lo volvía a abrir un segundo después en cada arranque.
 */
export function decideTurnoAutomatico(x: { ordenes: readonly OrdenParaTurno[]; nombre: string | null | undefined; turnoAbierto: TurnoParaRegla | null; nativa: boolean; hoy?: string | null; cargado?: boolean }): "abrir" | "cerrar" | null {
  if (!x.nativa || x.cargado === false) return null;
  const cargadas = ordenesCargadasDe(x.ordenes, x.nombre, x.hoy);
  if (cargadas > 0) return x.turnoAbierto ? null : "abrir";
  if (x.turnoAbierto && !x.turnoAbierto.ended_at && x.turnoAbierto.note === NOTA_TURNO_AUTOMATICO) {
    const deHoy = !!x.hoy && !!x.turnoAbierto.started_at && isoInTZ(new Date(x.turnoAbierto.started_at)) === x.hoy;
    if (deHoy && ordenesPorRecogerDe(x.ordenes, x.nombre, x.hoy!) > 0) return null;
    return "cerrar";
  }
  return null;
}

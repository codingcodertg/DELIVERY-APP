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
 * ¿Es un turno AUTOMÁTICO que se quedó abierto de un día anterior? Terminó en el corte de aquel día (`corte-del-gps.ts`), lleve
 * la carga que lleve, aunque la página del teléfono, congelada, no lo haya cerrado: la primera carga de hoy abre el suyo.
 * `diaDeInicio` y `hoy` son días de Texas (AAAA-MM-DD).
 */
export function turnoAutomaticoVencido(x: { note: string | null | undefined; diaDeInicio: string; hoy: string }): boolean {
  return x.note === NOTA_TURNO_AUTOMATICO && x.diaDeInicio < x.hoy;
}

/** ¿Este chofer recogió o entregó algo HOY? Es lo que vuelve a encender el GPS de un turno a mano que sigue abierto de ayer. */
export function trabajoHoy(ordenes: readonly { assigned_driver: string | null; pickup_gps_at?: string | null; pod_delivered_at?: string | null }[], nombre: string | null | undefined, hoy: string): boolean {
  const n = (nombre ?? "").trim();
  const esHoy = (iso: string | null | undefined) => !!iso && isoInTZ(new Date(iso)) === hoy;
  return !!n && ordenes.some((o) => (o.assigned_driver ?? "").trim() === n && (esHoy(o.pickup_gps_at) || esHoy(o.pod_delivered_at)));
}

/**
 * ¿Este turno abierto enciende el GPS hoy? El que empezó hoy, sí. Uno de otro día quedó apagado en el corte: el automático ya
 * terminó, y el marcado a mano (que nadie cierra por él) espera a la primera orden del día, como cualquier turno.
 */
export function turnoEnciendeElGps(x: { note: string | null | undefined; diaDeInicio: string; hoy: string; trabajoHoy: boolean }): boolean {
  return x.diaDeInicio >= x.hoy || (!turnoAutomaticoVencido(x) && x.trabajoHoy);
}

/**
 * Qué toca hacer con el turno de este chofer ahora mismo.
 *  · «abrir»: lleva algo cargado y no tiene turno abierto.
 *  · «cerrar»: no lleva nada cargado, no le queda nada de hoy por recoger, y su turno abierto es automático. Lo que falta
 *    por recoger solo sostiene un turno que empezó HOY: uno de ayer se cierra, y la primera carga de hoy abre el suyo.
 *    También se cierra uno automático de otro día, lleve lo que lleve.
 *  · null: nada (fuera de la app nativa, turno manual, o ya está como debe).
 *
 * `apagado`: ya pasó el corte de hoy (7 PM, o su tienda desde las 6). Nada abre un turno hasta mañana, y el automático se cierra.
 *
 * `cargado: false` = las órdenes aún no llegaron del servidor: no se decide nada. Los turnos pueden llegar antes que las
 * órdenes, y con la lista vacía la regla cerraba el turno y lo volvía a abrir un segundo después en cada arranque.
 */
export function decideTurnoAutomatico(x: { ordenes: readonly OrdenParaTurno[]; nombre: string | null | undefined; turnoAbierto: TurnoParaRegla | null; nativa: boolean; hoy?: string | null; cargado?: boolean; apagado?: boolean }): "abrir" | "cerrar" | null {
  if (!x.nativa) return null;
  const automatico = !!x.turnoAbierto && !x.turnoAbierto.ended_at && x.turnoAbierto.note === NOTA_TURNO_AUTOMATICO;
  if (x.apagado) return automatico ? "cerrar" : null;
  if (x.cargado === false) return null;
  const diaDeInicio = x.turnoAbierto?.started_at ? isoInTZ(new Date(x.turnoAbierto.started_at)) : null;
  if (automatico && x.hoy && diaDeInicio && turnoAutomaticoVencido({ note: x.turnoAbierto!.note, diaDeInicio, hoy: x.hoy })) return "cerrar";
  const cargadas = ordenesCargadasDe(x.ordenes, x.nombre, x.hoy);
  if (cargadas > 0) return x.turnoAbierto ? null : "abrir";
  if (automatico) {
    const deHoy = !!x.hoy && diaDeInicio === x.hoy;
    if (deHoy && ordenesPorRecogerDe(x.ordenes, x.nombre, x.hoy!) > 0) return null;
    return "cerrar";
  }
  return null;
}

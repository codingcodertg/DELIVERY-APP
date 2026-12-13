/**
 * Inactividad: el tiempo sin teclado ni ratón no se paga (2026-12-13).
 *
 * Antes la página calculaba "inactivo ahora" cada segundo y no lo sumaba nunca: lo único que
 * movía `idle_seconds` era un bloqueo corto (D-510). Una sesión olvidada abierta cobraba la noche.
 *
 * 2026-12-13, decisión del dueño: NO hay descuento a los 5 min. Solo remotos. La única regla: 30 min sin
 * teclado, ratón ni pantalla (o bloqueado/dormido) => el reloj se para y la fila se cierra donde empezó la
 * inactividad. Por debajo de 30 min todo se paga. (Lo de abajo describe los tramos; ya no restan.)
 *
 * Aquí vive la cuenta, sin React y sin Electron (como `pausa-de-energia.ts`):
 *  - Sin actividad durante `limiteSeg` (5 min por defecto) se abre un tramo inactivo FECHADO
 *    en la última actividad: el tramo entero es inactivo, no solo lo que pasa del límite.
 *  - Un bloqueo / suspensión abre el tramo en el instante del bloqueo (si no estaba ya abierto).
 *  - La siguiente actividad cierra el tramo en ese instante.
 *  - Con el tramo abierto `autoparoSeg` (30 min por defecto) se avisa UNA vez: hay que parar la
 *    sesión EN EL INICIO DEL TRAMO (`desdeMs`), no ahora.
 *  - En comida / descanso no se abre tramo (ese rato ya se resta como descanso: no se cuenta dos veces).
 *  - Nunca empieza antes del suelo (arranque de la fila, fin del último descanso, reinicio).
 *  - Un reloj que va hacia atrás nunca da segundos negativos.
 *
 * Quién la alimenta (Cronometro.tsx):
 *  - escritorio nuevo (0.0.50+, getActivity con `idle`): el propio escritorio detecta, la página
 *    solo copia (`escritorio()`), sin autodetección;
 *  - escritorio viejo: actividad = entradas del sistema o pantalla en movimiento (el tick), con autodetección;
 *  - navegador: eventos de la página (ratón, teclas, toque, volver a la pestaña), con autodetección.
 */

export const INACTIVO_DEFECTO_MIN = 5;
/** `live_note` de una fila cerrada por el autoparo de inactividad (como `CAP_CLOSE_NOTE`). */
export const IDLE_STOP_NOTE = "closed:idle";
export const AUTOPARO_DEFECTO_MIN = 30;

/** Igual que el escritorio (idle-monitor.js): 0 / vacío / inválido = valores por defecto. */
export function limitesDeInactividad(s: { idleLimitMin?: unknown; autoStopMin?: unknown } = {}) {
  const lim = Number(s.idleLimitMin);
  const stop = Number(s.autoStopMin);
  // Decisión del dueño (2026-12-13): sin descuento a los 5 min. La única regla es el autoparo: el tramo se
  // detecta al llegar al autoparo (fechado en la última entrada) y se para ahí mismo. `idleLimitMin` ya no cuenta.
  void lim;
  const autoStopMin = Number.isFinite(stop) && stop > 0 ? stop : AUTOPARO_DEFECTO_MIN;
  const idleLimitMin = autoStopMin;
  return { idleLimitMin, autoStopMin, limiteSeg: Math.round(idleLimitMin * 60), autoparoSeg: Math.round(autoStopMin * 60) };
}

export type AutoparoInactivo = { desdeMs: number; segundos: number };

export class MonitorInactividad {
  limiteSeg: number;
  autoparoSeg: number;
  /** Segundos inactivos de tramos ya cerrados en esta fila (más lo heredado al reiniciar). */
  cerradosSeg = 0;
  /** Inicio del tramo abierto, o null. */
  abiertoDesdeMs: number | null = null;
  ultimaActividadMs: number;
  /** Nada empieza antes de esto. */
  sueloMs: number;
  enDescanso = false;
  autoparoAvisado = false;

  constructor(ahoraMs: number, lim: { limiteSeg: number; autoparoSeg: number } = limitesDeInactividad()) {
    this.limiteSeg = lim.limiteSeg;
    this.autoparoSeg = lim.autoparoSeg;
    this.ultimaActividadMs = ahoraMs;
    this.sueloMs = ahoraMs;
  }

  configurar(lim: { limiteSeg: number; autoparoSeg: number }) { this.limiteSeg = lim.limiteSeg; this.autoparoSeg = lim.autoparoSeg; }

  /** Fila nueva, adopción o Start: `baseSeg` = inactividad ya medida de esta fila (p. ej. tras recargar). */
  reiniciar(ahoraMs: number, baseSeg = 0, desdeMs = ahoraMs) {
    this.cerradosSeg = Math.max(0, Math.round(Number(baseSeg) || 0));
    this.abiertoDesdeMs = null;
    this.autoparoAvisado = false;
    this.enDescanso = false;
    // `desdeMs` (≤ ahora): última vez que se sabe que había alguien. Al adoptar una fila del navegador
    // es su último latido: el rato con la pestaña cerrada no tuvo entrada.
    this.sueloMs = Math.min(desdeMs, ahoraMs);
    this.ultimaActividadMs = this.sueloMs;
  }

  private abrir(ms: number) {
    if (this.abiertoDesdeMs !== null || this.enDescanso) return;
    this.abiertoDesdeMs = Math.max(ms, this.sueloMs);
    this.autoparoAvisado = false;
  }

  private cerrar(ms: number) {
    if (this.abiertoDesdeMs === null) return;
    // Decisión del dueño (2026-12-13): la inactividad por debajo del autoparo SE PAGA. Cerrar un tramo no resta nada.
    void ms;
    this.abiertoDesdeMs = null;
    this.autoparoAvisado = false;
  }

  /** Hubo entrada (o pantalla en movimiento) en `ms`. Cierra el tramo abierto. */
  actividad(ms: number) {
    if (ms > this.ultimaActividadMs) this.ultimaActividadMs = ms;
    if (this.abiertoDesdeMs !== null && ms > this.abiertoDesdeMs) this.cerrar(ms);
  }

  /** Bloqueo o suspensión en `ms`: abre el tramo ahí si no hay uno ya (se queda el más antiguo). */
  bloqueo(ms: number) { this.abrir(ms); }

  /** Estado que da el escritorio nuevo (getActivity): él detecta, aquí solo se copia. */
  escritorio(ahoraMs: number, e: { idle: boolean; idleSinceMs?: number | null }) {
    if (e.idle) {
      const desde = Number(e.idleSinceMs);
      this.abrir(Number.isFinite(desde) && desde > 0 ? Math.min(desde, ahoraMs) : ahoraMs);
    } else if (this.abiertoDesdeMs !== null) {
      this.actividad(ahoraMs);
    }
  }

  descanso(activo: boolean, ms: number) {
    if (activo) { this.cerrar(ms); this.enDescanso = true; return; }
    this.enDescanso = false;
    this.sueloMs = Math.max(this.sueloMs, ms);
    this.ultimaActividadMs = Math.max(this.ultimaActividadMs, ms);
  }

  /**
   * Cada tick. Con `detectar` abre el tramo si pasó el límite sin actividad (fechado en la última).
   * Devuelve el autoparo la primera vez que el tramo abierto llega al límite de 30 min.
   */
  revisar(ahoraMs: number, detectar: boolean): AutoparoInactivo | null {
    if (detectar && this.abiertoDesdeMs === null && !this.enDescanso
        && ahoraMs - this.ultimaActividadMs >= this.limiteSeg * 1000) {
      this.abrir(this.ultimaActividadMs);
    }
    const desde = this.abiertoDesdeMs;
    if (desde !== null && !this.autoparoAvisado && ahoraMs - desde >= this.autoparoSeg * 1000) {
      this.autoparoAvisado = true;
      return { desdeMs: desde, segundos: Math.round((ahoraMs - desde) / 1000) };
    }
    return null;
  }

  /** ¿Está abierto el tramo? */
  get inactivo() { return this.abiertoDesdeMs !== null; }

  /** Segundos inactivos hasta `ms` (cerrados + lo abierto hasta ahí). Lo que va a `idle_seconds` y se resta. */
  segundos(ms: number): number {
    // Solo lo heredado de la fila: un tramo abierto o cerrado no se descuenta (se paga hasta el autoparo,
    // y el autoparo cierra la fila en el inicio del tramo, así que lo de después no cae en ninguna fila).
    void ms;
    return this.cerradosSeg;
  }
}

/** Lo que se paga: transcurrido menos comida, descanso e inactividad, nunca negativo. */
export function segundosPagados(a: { transcurridoSeg: number; comidaSeg: number; descansoSeg: number; inactivoSeg: number }): number {
  return Math.max(0, a.transcurridoSeg - a.comidaSeg - a.descansoSeg - a.inactivoSeg);
}

/** ¿Se mide la inactividad del navegador? Solo para quien cronometra (no para quien ficha entrada/salida, 372). */
export function inactividadEnNavegador(trackMode: string): boolean {
  return trackMode !== "inout";
}

/**
 * Quién tiene el autoparo de 30 min (decisión del dueño 2026-12-13): por ahora SOLO Andrés (el dueño),
 * para probarlo. Los demás (Nick Huerta y el resto de remotos) siguen como antes de este cambio.
 * Para activarlo a otra persona: añadir su employee_uid (= profiles.id, = timetracker.employee_settings.id)
 * a esta lista. Sin migración. Además tiene que ser remoto (worker_type "remote").
 */
export const AUTOPARO_EMPLOYEE_UIDS: readonly string[] = [
  "acf43ad5-a937-419b-980c-ef57d45b67c6", // ANDRES UGARTE (dueño)
];

/** El autoparo: remoto Y en la lista `AUTOPARO_EMPLOYEE_UIDS`. */
export function autoparoParaPersona(workerType: string, employeeUid: string | null | undefined): boolean {
  return workerType === "remote" && !!employeeUid && AUTOPARO_EMPLOYEE_UIDS.includes(employeeUid);
}

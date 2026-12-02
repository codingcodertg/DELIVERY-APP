/**
 * Cada cuánto el cronómetro GUARDA en la base (D-1004, aviso de Supabase «running out of Disk IO Budget», 12 nov).
 *
 * El reloj sigue contando cada segundo en el aparato, y cada 10 s refresca su estado local (localStorage, sin base:
 * reanudar tras recargar, D-916/D-197). Lo que baja es el UPDATE a `timetracker.sessions`: antes cada 10 s por persona
 * (~236 000 escrituras, el mayor gasto de disco de la base); ahora como mucho cada 120 s. No se pierde tiempo: parar,
 * pausar/descanso, cambiar de fila y cerrar la página (`pagehide` + sendBeacon) siguen guardando al instante, y el
 * cron solo cierra una sesión tras 15 min sin latido (LATIDO_MAX_MS), muy por encima de 120 s.
 */
export const LATIDO_DB_MS = 120_000;

/**
 * Cada cuánto late el reloj EN EL APARATO (marca de reanudación, estado vivo y, si toca, la base).
 *
 * Antes era `el % 10 === 0`: el segundo transcurrido tenía que caer justo en múltiplo de diez. Con la pestaña visible
 * el tick va cada segundo y siempre cae; con la pestaña en segundo plano Chrome estrangula los temporizadores a uno por
 * minuto, alineados al minuto, y `el` avanza de 60 en 60: su resto entre 10 **no cambia nunca**, así que si no era 0
 * no se guardaba nada mientras la pestaña siguiera oculta. A los 16 min la base cortaba la fila en su último latido
 * (305, `closed:guard`) o la página la daba por huérfana al volver (`closed:orphan-page`). Encaja con «el timer se
 * para solo» del cronómetro web (2 dic 2026: fila 09:28→09:32 cerrada por 305 y nuevo Start a las 09:50), aunque no
 * todas sus filas cortas se explican así. Ahora se mide el tiempo desde el último latido.
 */
export const LATIDO_LOCAL_MS = 10_000;

/** ¿Toca latir? Sí la primera vez y en cuanto pasaron `LATIDO_LOCAL_MS`, caiga el tick donde caiga. */
export function tocaLatidoLocal(ultimoMs: number | null, ahoraMs: number, cadaMs: number = LATIDO_LOCAL_MS): boolean {
  if (ultimoMs === null) return true;
  if (ahoraMs < ultimoMs) return true;
  return ahoraMs - ultimoMs >= cadaMs;
}

/** ¿Toca escribir en la base? Sí la primera vez (sin escritura previa) y cuando ya pasó el intervalo. */
export function tocaGuardarEnBase(ultimoMs: number | null, ahoraMs: number, cadaMs: number = LATIDO_DB_MS): boolean {
  if (ultimoMs === null) return true;
  if (ahoraMs < ultimoMs) return true; // el reloj del aparato retrocedió: mejor guardar que esperar
  return ahoraMs - ultimoMs >= cadaMs;
}

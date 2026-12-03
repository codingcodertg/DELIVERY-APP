/**
 * Qué proyecto se pone solo al arrancar el cronómetro cuando no hay ninguno elegido (2026-12).
 * Desde el 30 nov el dueño (dos proyectos) arrancaba sin proyecto y sus horas se guardaban con
 * `assignment_id` null: no salían en los totales del proyecto. Reglas:
 *  - sin proyectos asignados → null (se arranca sin proyecto, como Francis);
 *  - un solo proyecto → ese;
 *  - el último usado (guardado por usuario) si sigue asignado;
 *  - si no, el de la sesión más reciente con proyecto todavía asignado;
 *  - si nada de eso → "elegir": hay que pedirle que elija antes de arrancar.
 */
export function proyectoPorDefecto(args: {
  asignaciones: string[];
  ultimoUsado: string | null | undefined;
  sesiones: { assignmentId?: string | null; startMs?: number | null }[];
}): string | null | "elegir" {
  const { asignaciones, ultimoUsado, sesiones } = args;
  if (asignaciones.length === 0) return null;
  if (asignaciones.length === 1) return asignaciones[0];
  if (ultimoUsado && asignaciones.includes(ultimoUsado)) return ultimoUsado;
  let mejor: { id: string; ms: number } | null = null;
  for (const s of sesiones) {
    if (!s.assignmentId || !asignaciones.includes(s.assignmentId)) continue;
    const ms = s.startMs ?? 0;
    if (!mejor || ms > mejor.ms) mejor = { id: s.assignmentId, ms };
  }
  return mejor ? mejor.id : "elegir";
}

export const claveUltimoProyecto = (uid: string) => "tt_lastUsedAssign_" + uid;

/** Totales de «Total hours tracked»: por proyecto, sin proyecto y la semana entera. */
export function totalesPorProyecto(
  sesiones: { assignmentId?: string | null; date?: string | null; durationSeconds?: number | null }[],
  enRango: (s: { date?: string | null }) => boolean,
): { porProyecto: Map<string, number>; sinProyecto: number; total: number } {
  const porProyecto = new Map<string, number>();
  let sinProyecto = 0, total = 0;
  for (const s of sesiones) {
    if (!enRango(s)) continue;
    const d = s.durationSeconds || 0;
    total += d;
    if (s.assignmentId) porProyecto.set(s.assignmentId, (porProyecto.get(s.assignmentId) ?? 0) + d);
    else sinProyecto += d;
  }
  return { porProyecto, sinProyecto, total };
}

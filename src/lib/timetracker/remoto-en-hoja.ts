import type { PayEntry } from "@/lib/clockin/payroll";

// D-1217 (help e5fe7aa2, Roberto: «Need remote people to have the same design layout as the in store people»): las sesiones
// cronometradas de un remoto se pintan en la MISMA hoja semanal que los fichajes de tienda. Cada sesión es un tramo
// (entrada → salida) sin comida; varias en un día salen como la marca «+N» de la hoja, igual que en tienda.
// D-1220 (el dueño, 29 nov: «mis breaks son clock out… así deberían mostrarse las entradas»): la hoja del remoto no tiene
// comida; cada entrada → salida es una pastilla. Antes de pintarlas: la sesión de 0 minutos no sale, y dos sesiones pegadas
// (la siguiente empieza menos de 1 min después de que acaba la anterior) son UNA. El id juntado es «tt:a+b» (las capturas
// se buscan por cada id).
// 2026-12-13 (Andrés, mié 9 dic: «3:24 AM → 9:31 AM 6:07» con 1:18 pagadas): lo que vale es `durationSeconds` (lo mismo que
// usan el talón, `period_hours` y los reportes), NO fin − inicio. Una sesión cerrada cuyo tiempo pagado es menos de la
// mitad de su intervalo (la compu se suspendió, el cron la cerró tarde) se pinta desde `fin − pagado`: así una fila de 1 s
// que abarca horas queda en 1 s y no sale, y no estira el bloque de la siguiente. Si el pagado es la mayoría del intervalo
// (inactividad, descansos dentro), se conserva el intervalo y lo no pagado va en `lunch_minutes`: la duración de la
// pastilla y los totales de la hoja son siempre la suma de `durationSeconds`.
const PEGADAS_MS = 60_000;
type SesionDeHoja = { id: string; startMs: number | null; endMs: number | null; durationSeconds?: number | null };

/** La sesión lista para la hoja: inicio efectivo y minutos no pagados (fin − inicio − pagado). */
function efectiva(s: SesionDeHoja): { id: string; startMs: number; endMs: number | null; noPagadoMs: number } {
  const startMs = s.startMs as number;
  if (s.endMs == null || s.durationSeconds == null) return { id: s.id, startMs, endMs: s.endMs, noPagadoMs: 0 };
  const intervalo = Math.max(0, s.endMs - startMs);
  const pagado = Math.min(intervalo, Math.max(0, s.durationSeconds) * 1000);
  if (pagado * 2 < intervalo) return { id: s.id, startMs: s.endMs - pagado, endMs: s.endMs, noPagadoMs: 0 };
  return { id: s.id, startMs, endMs: s.endMs, noPagadoMs: intervalo - pagado };
}

export function sesionesComoFichajes(uid: string, sesiones: readonly SesionDeHoja[]): PayEntry[] {
  const ordenadas = sesiones
    .filter((s) => s.startMs != null)
    .map(efectiva)
    .filter((s) => !(s.endMs != null && s.endMs - s.startMs < 60_000))
    .sort((a, b) => a.startMs - b.startMs);
  const juntas: { ids: string[]; startMs: number; endMs: number | null; noPagadoMs: number }[] = [];
  for (const s of ordenadas) {
    const ultima = juntas[juntas.length - 1];
    if (ultima && ultima.endMs != null && s.startMs - ultima.endMs < PEGADAS_MS) {
      ultima.ids.push(s.id);
      // El hueco (< 1 min) entre las dos tampoco se paga.
      ultima.noPagadoMs += Math.max(0, s.startMs - ultima.endMs) + s.noPagadoMs;
      ultima.endMs = s.endMs == null ? null : Math.max(ultima.endMs, s.endMs);
    } else juntas.push({ ids: [s.id], startMs: s.startMs, endMs: s.endMs, noPagadoMs: s.noPagadoMs });
  }
  return juntas.map((s) => ({
    id: `tt:${s.ids.join("+")}`,
    employee_id: uid,
    clock_in_at: new Date(s.startMs).toISOString(),
    clock_out_at: s.endMs != null ? new Date(s.endMs).toISOString() : null,
    lunch_minutes: s.noPagadoMs / 60_000,
    status: s.endMs != null ? "closed" : "open",
  }));
}

import type { PayEntry } from "@/lib/clockin/payroll";

// D-1217 (help e5fe7aa2, Roberto: «Need remote people to have the same design layout as the in store people»): las sesiones
// cronometradas de un remoto se pintan en la MISMA hoja semanal que los fichajes de tienda. Cada sesión es un tramo
// (entrada → salida) sin comida; varias en un día salen como la marca «+N» de la hoja, igual que en tienda.
// D-1220 (el dueño, 29 nov: «mis breaks son clock out… así deberían mostrarse las entradas»): la hoja del remoto no tiene
// comida; cada entrada → salida es una pastilla. Antes de pintarlas: la sesión de 0 minutos no sale, y dos sesiones pegadas
// (la siguiente empieza menos de 1 min después de que acaba la anterior) son UNA. El id juntado es «tt:a+b» (las capturas
// se buscan por cada id).
const PEGADAS_MS = 60_000;
export function sesionesComoFichajes(uid: string, sesiones: readonly { id: string; startMs: number | null; endMs: number | null }[]): PayEntry[] {
  const ordenadas = sesiones
    .filter((s) => s.startMs != null && !(s.endMs != null && s.endMs - (s.startMs as number) < 60_000))
    .sort((a, b) => (a.startMs as number) - (b.startMs as number));
  const juntas: { ids: string[]; startMs: number; endMs: number | null }[] = [];
  for (const s of ordenadas) {
    const ultima = juntas[juntas.length - 1];
    if (ultima && ultima.endMs != null && (s.startMs as number) - ultima.endMs < PEGADAS_MS) {
      ultima.ids.push(s.id);
      ultima.endMs = s.endMs == null ? null : Math.max(ultima.endMs, s.endMs);
    } else juntas.push({ ids: [s.id], startMs: s.startMs as number, endMs: s.endMs });
  }
  return juntas
    .map((s) => ({ id: s.ids.join("+"), startMs: s.startMs, endMs: s.endMs }))
    .map((s) => ({
      id: `tt:${s.id}`,
      employee_id: uid,
      clock_in_at: new Date(s.startMs as number).toISOString(),
      clock_out_at: s.endMs != null ? new Date(s.endMs).toISOString() : null,
      lunch_minutes: 0,
      status: s.endMs != null ? "closed" : "open",
    }));
}

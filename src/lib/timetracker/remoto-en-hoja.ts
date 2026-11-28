import type { PayEntry } from "@/lib/clockin/payroll";

// D-1217 (help e5fe7aa2, Roberto: «Need remote people to have the same design layout as the in store people»): las sesiones
// cronometradas de un remoto se pintan en la MISMA hoja semanal que los fichajes de tienda. Cada sesión es un tramo
// (entrada → salida) sin comida; varias en un día salen como la marca «+N» de la hoja, igual que en tienda.
export function sesionesComoFichajes(uid: string, sesiones: readonly { id: string; startMs: number | null; endMs: number | null }[]): PayEntry[] {
  return sesiones
    .filter((s) => s.startMs != null)
    .sort((a, b) => (a.startMs as number) - (b.startMs as number))
    .map((s) => ({
      id: `tt:${s.id}`,
      employee_id: uid,
      clock_in_at: new Date(s.startMs as number).toISOString(),
      clock_out_at: s.endMs != null ? new Date(s.endMs).toISOString() : null,
      lunch_minutes: 0,
      status: s.endMs != null ? "closed" : "open",
    }));
}

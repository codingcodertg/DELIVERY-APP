import type { AnySupabase } from "@/lib/clockin/supabase/types";

/** No se quita: hay horas de esta asignación que aún no se han pagado y se quedarían sin tarifa (en $0). */
export class AsignacionConHoras extends Error {
  constructor(public readonly horas: number) {
    super(`This assignment has ${horas.toFixed(2)} unpaid hours. Pay them first.`);
    this.name = "AsignacionConHoras";
  }
}

/** Recibe las sesiones SIN PAGAR de la asignación. Un cronómetro en marcha cuenta aunque todavía marque cero. */
export function compruebaSinPagar(sesiones: { durationSeconds?: number | null; isLive?: boolean | null }[]): void {
  const segundos = sesiones.reduce((n, s) => n + (s.durationSeconds || 0), 0);
  if (segundos > 0 || sesiones.some((s) => s.isLive)) throw new AsignacionConHoras(segundos / 3600);
}

/**
 * Quita una asignación. Al borrarla, la base deja sus sesiones sin asignación, y sin asignación no hay tarifa; por eso antes
 * se comprueba que no quede nada por pagar. Si no se puede comprobar, no se borra.
 */
export async function quitaAsignacion(supabase: AnySupabase, id: string): Promise<void> {
  const { data, error } = await supabase.from("sessions").select("duration_seconds, is_live").eq("assignment_id", id).is("payroll_id", null);
  if (error) throw error;
  compruebaSinPagar(((data ?? []) as { duration_seconds: number | null; is_live: boolean | null }[])
    .map((s) => ({ durationSeconds: s.duration_seconds, isLive: s.is_live })));
  const { error: fallo } = await supabase.from("assignments").delete().eq("id", id);
  if (fallo) throw fallo;
}

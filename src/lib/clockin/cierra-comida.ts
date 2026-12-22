import type { AnySupabase } from "@/lib/clockin/supabase/types";
import { conMarcaDeRevisar, regresoAlCerrar } from "./comida-abierta";

/**
 * Cierra el almuerzo abierto de un turno que alguien está cerrando por la persona. Va ANTES de cerrar el turno: en un
 * periodo firmado la base (436) solo deja cerrar un almuerzo mientras su turno sigue abierto. `deshacer` lo reabre si
 * después el turno no se pudo cerrar.
 */
export async function cierraComidaAbierta(supabase: AnySupabase, entryId: string, cierre: string): Promise<
  | { ok: true; revisar: boolean; deshacer: () => Promise<void> }
  | { ok: false; message: string }
> {
  const { data, error } = await supabase
    .from("exceptions")
    .select("id, left_at, note")
    .eq("time_entry_id", entryId)
    .eq("type", "leaving_while_clocked_in")
    .eq("reason", "lunch")
    .is("returned_at", null);
  if (error) return { ok: false, message: error.message };
  const abiertas = ((data ?? []) as { id: string; left_at: string | null; note: string | null }[]).filter((c) => c.left_at);
  const hechas: typeof abiertas = [];
  const deshacer = async () => {
    for (const c of hechas) await supabase.from("exceptions").update({ returned_at: null, note: c.note }).eq("id", c.id);
  };
  for (const c of abiertas) {
    const { error: fallo } = await supabase
      .from("exceptions")
      .update({ returned_at: regresoAlCerrar(c.left_at!, cierre), note: conMarcaDeRevisar(c.note) })
      .eq("id", c.id)
      .is("returned_at", null);
    if (fallo) { await deshacer(); return { ok: false, message: fallo.message }; }
    hechas.push(c);
  }
  return { ok: true, revisar: hechas.length > 0, deshacer };
}

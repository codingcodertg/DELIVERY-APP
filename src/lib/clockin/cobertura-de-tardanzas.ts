import "server-only";
import { createClient } from "@/lib/supabase/server";
import { perfilesDeMiEquipo } from "@/lib/clockin/equipo";
import type { AnySupabase } from "@/lib/clockin/supabase/types";
import { coberturaDeTardanzas, type CoberturaDeTardanzas } from "@/lib/clockin/gerentes-de-tienda";
import { todayISO } from "@/lib/utils";

/** A quién le llegan los avisos de tardanza, tienda por tienda, con la sesión del admin. `null`: no se pudo leer. */
export async function leeCoberturaDeTardanzas(supabase: Awaited<ReturnType<typeof createClient>>): Promise<CoberturaDeTardanzas | null> {
  const tt = supabase.schema("clockin");
  const [equipo, hub, sitios, turnos] = await Promise.all([
    perfilesDeMiEquipo(supabase as unknown as AnySupabase),
    supabase.from("profiles").select("id, role, store, visible_stores, left_at"),
    tt.from("job_sites").select("id, name"),
    tt.from("scheduled_shifts").select("employee_id").gte("shift_date", todayISO()),
  ]);
  if (!equipo.length || hub.error || sitios.error || turnos.error) return null;
  const hubDe = new Map((hub.data ?? []).map((x) => [x.id as string, x]));
  return coberturaDeTardanzas({
    personas: equipo.filter((e) => e.active !== false).map((e) => {
      const h = hubDe.get(e.id);
      return {
        id: e.id, nombre: e.full_name ?? "—", nivel: e.role, storeId: e.store_id, extraStoreIds: e.extra_store_ids,
        rolDelHub: h?.role ?? null, tiendaDelHub: h?.store ?? null, tiendasVisibles: h?.visible_stores ?? null, leftAt: h?.left_at ?? null,
      };
    }),
    sitios: new Map((sitios.data ?? []).map((x) => [x.id as string, x.name as string])),
    conTurno: new Set((turnos.data ?? []).map((x) => x.employee_id as string)),
  });
}

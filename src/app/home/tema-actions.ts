"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { COOKIE_TEMA_DEMO, esModoDelTema, FILA_DEL_TEMA } from "@/lib/temas-del-hub";

const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/** El interruptor del tema del hub (solo admin). Se escribe en SU fila de `timetracker.settings` (id `hub_theme`), con
 *  la llave de servicio tras comprobar el rol: la RLS de esa tabla es la de Time Tracker, no la del hub. */
export async function guardaModoDelTema(modo: string): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!esModoDelTema(modo)) return { ok: false, message: "Invalid mode." };
  if (LOCAL_MODE) {
    (await cookies()).set(COOKIE_TEMA_DEMO, modo, { path: "/", sameSite: "lax" });
    revalidatePath("/home");
    return { ok: true };
  }
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };
  const { data: p } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (p?.role !== "admin") return { ok: false, message: "Only an admin can change the hub theme." };
  const { error } = await createAdminClient().schema("timetracker").from("settings")
    .upsert({ id: FILA_DEL_TEMA, data: { mode: modo, changed_by: user.id, changed_at: new Date().toISOString() } });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/home");
  return { ok: true };
}

import "server-only";
import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { COOKIE_TEMA_DEMO, esModoDelTema, FILA_DEL_TEMA, type ModoDelTema } from "@/lib/temas-del-hub";

const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/** El modo del interruptor (auto / on / off). Lo lee el servidor con la llave de servicio porque el hub lo ve gente sin
 *  Time Tracker (la RLS de `timetracker.settings` es de Time Tracker). Cualquier fallo = `auto`: las fechas mandan. */
export async function leeModoDelTema(): Promise<ModoDelTema> {
  try {
    if (LOCAL_MODE) {
      const v = (await cookies()).get(COOKIE_TEMA_DEMO)?.value;
      return esModoDelTema(v) ? v : "auto";
    }
    const { data } = await createAdminClient().schema("timetracker").from("settings").select("data").eq("id", FILA_DEL_TEMA).maybeSingle();
    const modo = (data?.data as { mode?: unknown } | null)?.mode;
    return esModoDelTema(modo) ? modo : "auto";
  } catch {
    return "auto";
  }
}

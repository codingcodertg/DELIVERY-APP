import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { emiteSenal } from "./senal";

/**
 * Los avisos de órdenes que publica iFloor (migración 455). Todo lo decide y lo escribe la base en chat_bot_trabajo(): qué hay de
 * nuevo, si toca por la hora, que no se repita y a quién señalar. Aquí solo se manda la señal en vivo, con ids.
 *
 * NO avisa al teléfono, y es a propósito: este fichero no conoce `avisos.ts`. Nunca lanza: quien lo llama ya terminó lo suyo.
 */
type Publicado = { mensaje_id: string; mensaje_seq: number | string; conversacion_id: string; senal: string[] | null };

export async function publicaLosAvisos(): Promise<number> {
  try {
    const { data, error } = await createAdminClient().rpc("chat_bot_trabajo");
    if (error) {
      // Sin la 455 no hay nada que hacer, ni que contar en el registro cada cinco minutos.
      if (error.code !== "PGRST202" && error.code !== "42883") console.error("[chat/bots]", error.code);
      return 0;
    }
    const nuevos = (data ?? []) as Publicado[];
    for (const m of nuevos) await emiteSenal(m.senal ?? [], { t: "mensaje", c: m.conversacion_id, m: m.mensaje_id, s: Number(m.mensaje_seq), a: null });
    return nuevos.length;
  } catch (e) {
    console.error("[chat/bots]", (e as Error).name);
    return 0;
  }
}

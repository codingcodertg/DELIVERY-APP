import "server-only";
import { after } from "next/server";
import { enviaAPersona } from "@/lib/push-de-avisos-servidor";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TipoDeConversacion } from "../contrato";
import { AVISO_ENSENA_EL_TEXTO, textoDelAviso } from "../reglas";

/**
 * El aviso al teléfono de un mensaje. A quién lo decide la base (chat_a_quien_avisar) y aquí no se amplía. Esa lista
 * delata quién silenció la conversación: la función es solo del servidor y la lista no sale de este fichero. El aviso va
 * unos segundos después, y solo para quien todavía no lo leyó: lo que ya se vio en la computadora no suena. No escribe
 * en la campana.
 */
export const ESPERA_ANTES_DE_AVISAR_MS = 8000;

export interface AvisoPendiente { conversacion_id: string; mensaje_id: string; seq: number }

/** Lo deja para después de responder. Nunca lanza. */
export function programaAviso(p: AvisoPendiente): void {
  try { after(() => avisaSiNoLoVio(p)); } catch (e) { console.error("[chat/aviso]", (e as Error).name); }
}

export async function avisaSiNoLoVio(p: AvisoPendiente): Promise<void> {
  try {
    const admin = createAdminClient();
    const quienes = await admin.rpc("chat_a_quien_avisar", { p_mensaje: p.mensaje_id });
    if (quienes.error) { console.error("[chat/aviso]", quienes.error.code); return; }
    const avisar = (quienes.data as string[] | null) ?? [];
    if (!avisar.length) return;
    await new Promise((r) => setTimeout(r, ESPERA_ANTES_DE_AVISAR_MS));
    const [m, c, mm] = await Promise.all([
      admin.from("chat_mensajes").select("autor_nombre, cuerpo, borrado_en").eq("id", p.mensaje_id).maybeSingle(),
      admin.from("chat_conversaciones").select("tipo, nombre").eq("id", p.conversacion_id).maybeSingle(),
      admin.from("chat_miembros").select("user_id, leido_hasta").eq("conversacion_id", p.conversacion_id).in("user_id", avisar),
    ]);
    const error = m.error ?? c.error ?? mm.error;
    // Si no se puede comprobar que sigue ahí y sin leer, no se avisa.
    if (error) { console.error("[chat/aviso]", error.code); return; }
    const msg = m.data as { autor_nombre: string; cuerpo: string; borrado_en: string | null } | null;
    const conv = c.data as { tipo: TipoDeConversacion; nombre: string | null } | null;
    if (!msg || msg.borrado_en || !conv) return;
    // Quien ya no es miembro no tiene fila: tampoco suena.
    const faltan = (mm.data as { user_id: string; leido_hasta: number | string }[]).filter((x) => Number(x.leido_hasta) < p.seq).map((x) => x.user_id);
    if (!faltan.length) return;

    const enEspanol = new Set<string>();
    if (!AVISO_ENSENA_EL_TEXTO) {
      const { data } = await admin.from("profiles").select("id").in("id", faltan).eq("language", "es");
      for (const x of (data ?? []) as { id: string }[]) enEspanol.add(x.id);
    }
    const r = await Promise.allSettled(faltan.map((uid) => enviaAPersona(admin, uid, textoDelAviso({
      conversacion_id: p.conversacion_id, mensaje_id: p.mensaje_id, autor: msg.autor_nombre, cuerpo: msg.cuerpo,
      tipo: conv.tipo, nombre: conv.nombre, es: enEspanol.has(uid),
    }))));
    const fallos = r.filter((x) => x.status === "rejected").length;
    if (fallos) console.error("[chat/aviso] sin enviar:", fallos);
  } catch (e) {
    console.error("[chat/aviso]", (e as Error).name);
  }
}

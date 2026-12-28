import "server-only";
import { after } from "next/server";
import { enviaAPersona } from "@/lib/push-de-avisos-servidor";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TipoDeConversacion } from "../contrato";
import { cuerpoLlano } from "../formato";
import { DETALLE_DEL_AVISO, textoDelAviso, type DetalleDelAviso } from "../reglas";

/**
 * El aviso al teléfono de un mensaje. A quién lo decide la base (chat_a_quien_avisar) y aquí no se amplía. Esa lista
 * delata quién silenció la conversación: la función es solo del servidor y la lista no sale de este fichero. El aviso va
 * unos segundos después, y solo para quien todavía no lo leyó: lo que ya se vio en la computadora no suena. No escribe
 * en la campana. Con el detalle «neutro» ni siquiera se leen el autor y el texto: lo que no se lee no se puede filtrar.
 */
export const ESPERA_ANTES_DE_AVISAR_MS = 8000;
/** El chat no tiene barrido que lo recoja después: si no llegó a ningún aparato por un fallo rápido (red o 5xx) y ninguno pudo recibirlo, se intenta otra vez, una sola. */
export const ESPERA_ANTES_DE_REINTENTAR_MS = 1500;

/** El envío de un aviso del chat a una persona, con su único segundo intento. */
export async function mandaElAviso(admin: ReturnType<typeof createAdminClient>, uid: string, aviso: ReturnType<typeof textoDelAviso>) {
  const uno = await enviaAPersona(admin, uid, aviso);
  if (uno.enviados || uno.dudosos || !uno.temporales) return uno;
  await new Promise((ok) => setTimeout(ok, ESPERA_ANTES_DE_REINTENTAR_MS));
  return enviaAPersona(admin, uid, aviso);
}

export interface AvisoPendiente {
  conversacion_id: string; mensaje_id: string; seq: number;
  /** Una respuesta de hilo: el mensaje que lo abre, y si además salió en la línea principal. */
  hilo_de?: string; tambien_al_canal?: boolean;
}

/** Lo deja para después de responder. Nunca lanza. */
export function programaAviso(p: AvisoPendiente): void {
  try { after(() => avisaSiNoLoVio(p)); } catch (e) { console.error("[chat/aviso]", (e as Error).name); }
}

export async function avisaSiNoLoVio(p: AvisoPendiente, detalle: DetalleDelAviso = DETALLE_DEL_AVISO): Promise<void> {
  try {
    const admin = createAdminClient();
    const quienes = await admin.rpc("chat_a_quien_avisar", { p_mensaje: p.mensaje_id });
    if (quienes.error) { console.error("[chat/aviso]", quienes.error.code); return; }
    const avisar = (quienes.data as string[] | null) ?? [];
    if (!avisar.length) return;
    await new Promise((r) => setTimeout(r, ESPERA_ANTES_DE_AVISAR_MS));
    const [m, c, mm, h] = await Promise.all([
      admin.from("chat_mensajes").select(detalle === "texto" ? "autor_nombre, cuerpo, meta, borrado_en" : "borrado_en").eq("id", p.mensaje_id).maybeSingle(),
      admin.from("chat_conversaciones").select("tipo, nombre, privado").eq("id", p.conversacion_id).maybeSingle(),
      admin.from("chat_miembros").select("user_id, leido_hasta").eq("conversacion_id", p.conversacion_id).in("user_id", avisar),
      p.hilo_de ? admin.from("chat_hilos_seguidos").select("user_id, leido_hasta").eq("raiz_id", p.hilo_de).in("user_id", avisar) : null,
    ]);
    const error = m.error ?? c.error ?? mm.error ?? h?.error;
    // Si no se puede comprobar que sigue ahí y sin leer, no se avisa.
    if (error) { console.error("[chat/aviso]", error.code); return; }
    const msg = m.data as { autor_nombre?: string; cuerpo?: string; meta?: unknown; borrado_en: string | null } | null;
    const conv = c.data as { tipo: TipoDeConversacion; nombre: string | null; privado: boolean | null } | null;
    if (!msg || msg.borrado_en || !conv) return;
    // En el aviso no hay negritas: las marcas de formato se quitan. Sin leer («neutro»), sigue sin haber cuerpo.
    const cuerpo = msg.cuerpo == null ? undefined : cuerpoLlano({ cuerpo: msg.cuerpo, meta: msg.meta });
    // Quien ya no es miembro no tiene fila: tampoco suena.
    // Una respuesta de hilo se lee en su hilo, que tiene su propio puntero: el de la línea principal solo cuenta si salió ahí.
    type Puntero = { user_id: string; leido_hasta: number | string };
    const leyo = (l: Puntero[], uid: string) => l.some((x) => x.user_id === uid && Number(x.leido_hasta) >= p.seq);
    const linea = mm.data as Puntero[], hilo = (h?.data ?? []) as Puntero[];
    const faltan = linea.map((x) => x.user_id).filter((uid) => !((!p.hilo_de || p.tambien_al_canal) && leyo(linea, uid)) && !leyo(hilo, uid));
    if (!faltan.length) return;

    // El idioma de cada quien. Si no se puede leer, inglés.
    const { data: idiomas } = await admin.from("profiles").select("id, language").in("id", faltan);
    const enEspanol = new Set(((idiomas ?? []) as { id: string; language: string | null }[]).filter((x) => x.language === "es").map((x) => x.id));
    const r = await Promise.allSettled(faltan.map(async (uid) => {
      const aviso = textoDelAviso({
        conversacion_id: p.conversacion_id, mensaje_id: p.mensaje_id, autor: msg.autor_nombre, cuerpo,
        tipo: conv.tipo, nombre: conv.nombre, privado: conv.privado, es: enEspanol.has(uid),
      }, detalle);
      await mandaElAviso(admin, uid, aviso);
    }));
    const fallos = r.filter((x) => x.status === "rejected").length;
    if (fallos) console.error("[chat/aviso] sin enviar:", fallos);
  } catch (e) {
    console.error("[chat/aviso]", (e as Error).name);
  }
}

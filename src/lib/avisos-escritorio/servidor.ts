import "server-only";
import { emiteATemas } from "@/lib/chat/servidor/senal";
import { EVENTO_DE_AVISO } from "./oyente";

/**
 * El aviso a la app de escritorio (iFloor para Windows). Electron no trae Web Push, así que no hay ningún aparato que
 * apuntar: se emite al tema privado de la persona y lo pinta la app que esté abierta con su sesión. Si no hay ninguna, no lo
 * oye nadie y no pasa nada. Lo llaman las dos funciones que hacen sonar los teléfonos (`enviaAPersona` y
 * `empujaASusAparatos`), DESPUÉS de decidir si toca avisar: aquí no se decide nada. Nunca lanza.
 *
 * El tema es el del chat (`chat:u:<uid>`): su política deja escuchar solo a esa persona y nunca dentro de «Cambiar usuario»,
 * y no mira si tiene el chat encendido. Por eso no hace falta una migración.
 */
export async function avisaAlEscritorio(userId: string, msg: { title: string; body: string; url?: string; tag?: string }): Promise<void> {
  try {
    await emiteATemas([userId], EVENTO_DE_AVISO, () => ({ t: msg.title.slice(0, 120), b: msg.body.slice(0, 180), u: msg.url ?? "/", g: msg.tag ?? "" }));
  } catch (e) {
    console.error("[avisos-escritorio]", (e as Error).name);
  }
}

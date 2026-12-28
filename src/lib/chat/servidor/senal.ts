import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { EVENTO_DE_SENAL, temaDe, type Senal } from "../contrato";

/**
 * La señal en vivo: un POST a la API de Broadcast con un mensaje por destinatario, cada uno a su tema PRIVADO. Lleva solo
 * ids. Nada de aquí lanza: el mensaje ya está guardado y quien no reciba la señal lo ve al volver a pedir su resumen.
 */
const LIMITE_MS = 4000;

export async function emiteSenal(para: readonly string[], senal: Senal | ((uid: string) => Senal)): Promise<boolean> {
  return emiteATemas(para, EVENTO_DE_SENAL, (uid) => (typeof senal === "function" ? senal(uid) : senal));
}

/** Lo mismo con cualquier evento: también lo usa el aviso de la app de escritorio (`lib/avisos-escritorio/servidor.ts`). */
export async function emiteATemas(para: readonly string[], evento: string, carga: (uid: string) => unknown): Promise<boolean> {
  const quienes = [...new Set(para)];
  if (!quienes.length) return true;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) return false;
  const messages = quienes.map((uid) => ({
    topic: temaDe(uid), event: evento, payload: carga(uid), private: true,
  }));
  try {
    const r = await fetch(url + "/realtime/v1/api/broadcast", {
      method: "POST",
      headers: {
        "content-type": "application/json", apikey: llave,
        // Las llaves nuevas no son un JWT y ahí no valen como Bearer.
        ...(llave.split(".").length === 3 ? { authorization: "Bearer " + llave } : {}),
      },
      body: JSON.stringify({ messages }),
      signal: AbortSignal.timeout(LIMITE_MS),
    });
    if (!r.ok) console.error("[chat/senal]", r.status);
    return r.ok;
  } catch (e) {
    console.error("[chat/senal]", (e as Error).name);
    return false;
  }
}

/** Los miembros de AHORA que usan el chat (y `ademas`): ni quien está de baja ni, en el ensayo, quien no está en él. null si no se pudo leer. */
export async function miembrosQueLoUsan(conversacionId: string, ademas: readonly string[] = []): Promise<string[] | null> {
  const admin = createAdminClient();
  const [m, a] = await Promise.all([
    admin.from("chat_miembros").select("user_id").eq("conversacion_id", conversacionId),
    admin.from("chat_ajustes").select("activo, piloto").eq("id", 1).maybeSingle(),
  ]);
  if (m.error || a.error || !a.data) { console.error("[chat/senal]", m.error?.code ?? a.error?.code ?? "sin ajustes"); return null; }
  const { activo, piloto } = a.data as { activo: boolean; piloto: string[] };
  const ids = [...new Set([...(m.data as { user_id: string }[]).map((x) => x.user_id), ...ademas])].filter((x) => activo || piloto.includes(x));
  if (!ids.length) return [];
  const p = await admin.from("profiles").select("id").in("id", ids).is("left_at", null);
  if (p.error) { console.error("[chat/senal]", p.error.code); return null; }
  return (p.data as { id: string }[]).map((x) => x.id);
}

/**
 * «Algo de esta conversación cambió», a sus miembros de AHORA (se llama después de escribir) y a `ademas`: quien acaba
 * de salir o a quien quitaron. Solo a quien usa el chat: ni a quien está de baja ni, en el ensayo, a quien no está en él.
 */
export async function senalaConversacion(conversacionId: string, ademas: readonly string[] = []): Promise<boolean> {
  try {
    const ids = await miembrosQueLoUsan(conversacionId, ademas);
    return ids ? await emiteSenal(ids, { t: "conversacion", c: conversacionId }) : false;
  } catch (e) {
    console.error("[chat/senal]", (e as Error).name);
    return false;
  }
}

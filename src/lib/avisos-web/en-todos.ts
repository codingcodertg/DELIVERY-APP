import { esNavegadorDeAndroid } from "@/lib/push-de-avisos";

/**
 * ¿A esta persona le suena TODO, también el navegador del teléfono que ya tiene la app? Es para quien está en la lista de prueba
 * del chat (`chat_ajustes.piloto`), y no mira si el chat ya se abrió a todos: el dueño pidió que se quede encendido
 * (2026-12-27). A los demás, cada aparato una vez.
 *
 * Solo pregunta cuando cambia algo (hay app y hay un navegador de Android). Si la base no contesta, la regla de siempre: la app suena igual.
 */
export async function suenaEnTodos(userId: string, tokens: string[], subs: { endpoint: string }[]): Promise<boolean> {
  if (!tokens.length || !subs.some(esNavegadorDeAndroid)) return false;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) return false;
  try {
    const r = await fetch(`${url}/rest/v1/chat_ajustes?select=id&id=eq.1&piloto=cs.${encodeURIComponent(`{${userId}}`)}`, {
      headers: { apikey: llave, Authorization: `Bearer ${llave}` }, cache: "no-store", signal: AbortSignal.timeout(3000),
    });
    return r.ok && ((await r.json()) as unknown[]).length > 0;
  } catch {
    return false;
  }
}

import { fcmConfigured, sendPush } from "@/lib/fcm";
import { destinosDelPush } from "@/lib/push-de-avisos";
import { sendToSub, webListo, type Sub } from "@/lib/web-push-envio";

/** Lo que se manda. `data` es para la app de Android; `url` (una ruta del hub) y `tag`, para la web. */
export interface Mensaje { title: string; body: string; data?: Record<string, string>; url?: string; tag?: string }

/** Lo que se lee en una pantalla bloqueada: un renglón o dos, no el mensaje entero. */
const LARGO_EN_LA_WEB = 180;
const recorta = (s: string) => (s.length > LARGO_EN_LA_WEB ? s.slice(0, LARGO_EN_LA_WEB - 1).trimEnd() + "…" : s);

/**
 * Reparte UN aviso entre los aparatos de UNA persona, con lo que ya se leyó de la base: la app de Android (FCM) y los
 * navegadores (Web Push), sin dos en el mismo aparato (`destinosDelPush`). Devuelve a cuántos llegó y borra los muertos
 * con las funciones que le pasan.
 */
export async function repartePush(a: {
  tokens: string[];
  subs: Sub[];
  msg: Mensaje;
  borraTokens?: (tokens: string[]) => PromiseLike<unknown>;
  borraSub?: (id: string) => PromiseLike<unknown>;
}): Promise<{ canal: "fcm" | "web" | "fcm+web" | null; enviados: number }> {
  const { msg } = a;
  const d = destinosDelPush({ tokens: a.tokens, subs: a.subs, fcmListo: fcmConfigured(), webListo: webListo() });
  const porWeb = async (subs: Sub[]) => {
    const r = await Promise.all(subs.map(async (s) => {
      const uno = await sendToSub(s, { title: msg.title, body: recorta(msg.body), url: msg.url, tag: msg.tag });
      if (uno.gone && s.id) await a.borraSub?.(s.id);
      return uno.ok;
    }));
    return r.filter(Boolean).length;
  };
  const [fcm, web] = await Promise.all([
    d.tokens.length ? sendPush(d.tokens, { title: msg.title, body: msg.body, data: msg.data }) : { sent: 0, dead: [] as string[] },
    porWeb(d.subs),
  ]);
  if (fcm.dead.length) await a.borraTokens?.(fcm.dead);
  // La app de Android ya no estaba (desinstalada): el navegador de ese teléfono, que se había callado por ella, sí avisa.
  const enviadosWeb = web + (d.reserva.length && !fcm.sent ? await porWeb(d.reserva) : 0);
  const canal = d.tokens.length && (fcm.sent || !enviadosWeb) ? (enviadosWeb ? "fcm+web" : "fcm") : d.subs.length || enviadosWeb ? "web" : null;
  return { canal, enviados: fcm.sent + enviadosWeb };
}

import { fcmConfigured, sendPush } from "@/lib/fcm";
import { destinosDelPush } from "@/lib/push-de-avisos";
import { sendToSub, webListo, type Sub } from "@/lib/web-push-envio";

/** Lo que se manda. `data` es para la app de Android; `url` (una ruta del hub) y `tag`, para la web. */
export interface Mensaje { title: string; body: string; data?: Record<string, string>; url?: string; tag?: string }

/** Lo que se lee en una pantalla bloqueada: un renglón o dos, no el mensaje entero. */
const LARGO_EN_LA_WEB = 180;
const recorta = (s: string) => (s.length > LARGO_EN_LA_WEB ? s.slice(0, LARGO_EN_LA_WEB - 1).trimEnd() + "…" : s);

/** Desde aquí, lo que falló en la app de Android pudo ser un tiempo agotado (los mismos 5 s que la web). */
const FCM_LENTO_MS = 5000;

/**
 * Reparte UN aviso entre los aparatos de UNA persona, con lo que ya se leyó de la base: la app de Android (FCM) y los
 * navegadores (Web Push), sin dos en el mismo aparato (`destinosDelPush`). Devuelve a cuántos llegó y borra los muertos
 * con las funciones que le pasan.
 *
 * `temporales`: en cuántos aparatos falló rápido por algo que pasa y vale la pena reintentar. En la web lo dice `sendToSub`
 * (un tiempo agotado no cuenta: puede haber llegado). De la app de Android, `sendPush` solo dice cuántos llegaron y cuáles
 * están muertos: el resto son respuestas de error de Firebase (5xx, pero también un 429 o un 4xx que no es de token muerto),
 * la credencial que no se pudo canjear, y los cortes de red; no se distinguen desde aquí. Si la llamada tardó
 * `FCM_LENTO_MS` o más, no se cuenta ninguno: pudo ser un tiempo agotado. Importa porque la app no lleva `tag`: un
 * reintento de algo que sí llegó se vería dos veces. No lanza: un fallo a medias no puede
 * parecer que no llegó a nadie, porque se mandaría dos veces a quien sí le llegó.
 */
export async function repartePush(a: {
  tokens: string[];
  subs: Sub[];
  msg: Mensaje;
  borraTokens?: (tokens: string[]) => PromiseLike<unknown>;
  borraSub?: (id: string) => PromiseLike<unknown>;
}): Promise<{ canal: "fcm" | "web" | "fcm+web" | null; enviados: number; temporales?: number }> {
  const { msg } = a;
  const d = destinosDelPush({ tokens: a.tokens, subs: a.subs, fcmListo: fcmConfigured(), webListo: webListo() });
  let temporales = 0;
  const borra = async (f: () => PromiseLike<unknown> | undefined) => { try { await f(); } catch { console.error("[push] no se pudo borrar un registro muerto"); } };
  const porWeb = async (subs: Sub[]) => {
    const r = await Promise.all(subs.map(async (s) => {
      const uno = await sendToSub(s, { title: msg.title, body: recorta(msg.body), url: msg.url, tag: msg.tag });
      if (uno.temporal) temporales++;
      const id = s.id;
      if (uno.gone && id) await borra(() => a.borraSub?.(id));
      return uno.ok;
    }));
    return r.filter(Boolean).length;
  };
  const porLaApp = async (tokens: string[]) => {
    const empezo = Date.now();
    const r = await sendPush(tokens, { title: msg.title, body: msg.body, data: msg.data }).catch(() => ({ sent: 0, dead: [] as string[] }));
    if (Date.now() - empezo < FCM_LENTO_MS) temporales += Math.max(0, tokens.length - r.sent - r.dead.length);
    return r;
  };
  const [fcm, web] = await Promise.all([d.tokens.length ? porLaApp(d.tokens) : { sent: 0, dead: [] as string[] }, porWeb(d.subs)]);
  if (fcm.dead.length) await borra(() => a.borraTokens?.(fcm.dead));
  // La app de Android ya no estaba (desinstalada): el navegador de ese teléfono, que se había callado por ella, sí avisa.
  const enviadosWeb = web + (d.reserva.length && !fcm.sent ? await porWeb(d.reserva) : 0);
  const canal = d.tokens.length && (fcm.sent || !enviadosWeb) ? (enviadosWeb ? "fcm+web" : "fcm") : d.subs.length || enviadosWeb ? "web" : null;
  return { canal, enviados: fcm.sent + enviadosWeb, ...(temporales ? { temporales } : {}) };
}

import { fcmConfigured, sendPush } from "@/lib/fcm";
import { AVISO_GENERICO, idDeLaMarca, tratoDeCada } from "@/lib/avisos-web/estado-de-dispositivos";
import { destinosDelPush } from "@/lib/push-de-avisos";
import { sendToSub, webListo, type Sub } from "@/lib/web-push-envio";

/** Lo que se manda. `data` es para la app de Android; `url` (una ruta del hub) y `tag`, para la web. */
export interface Mensaje { title: string; body: string; data?: Record<string, string>; url?: string; tag?: string;
  /** Si el texto es privado: lo que se enseña en un aparato que Security no conoce (`tratoDeCada`). */
  neutro?: { title: string; body: string } }

/** Lo que se lee en una pantalla bloqueada: un renglón o dos, no el mensaje entero. */
const LARGO_EN_LA_WEB = 180;
const recorta = (s: string) => (s.length > LARGO_EN_LA_WEB ? s.slice(0, LARGO_EN_LA_WEB - 1).trimEnd() + "…" : s);

/** Desde aquí, lo que falló en la app de Android pudo ser un tiempo agotado (los mismos 5 s que la web). */
const FCM_LENTO_MS = 5000;
/** Como `FALLO_RAPIDO_MS` de la web: un fallo de la app solo se reintenta si llegó así de pronto. */
const FCM_RAPIDO_MS = 1000;

/**
 * Reparte UN aviso entre los aparatos de UNA persona, con lo que ya se leyó de la base: la app de Android (FCM) y los
 * navegadores (Web Push), sin dos en el mismo aparato (`destinosDelPush`). Devuelve a cuántos llegó y borra los muertos
 * con las funciones que le pasan.
 *
 * `temporales`: en cuántos aparatos falló rápido por algo que pasa y vale la pena reintentar. En la web lo dice `sendToSub`
 * (ni lo lento ni un tiempo agotado cuentan). De la app de Android, `sendPush` solo dice cuántos llegaron y cuáles
 * están muertos: el resto son respuestas de error de Firebase (5xx, pero también un 429 o un 4xx que no es de token muerto),
 * la credencial que no se pudo canjear, y los cortes de red; no se distinguen desde aquí. Solo cuentan si la llamada tardó
 * menos de `FCM_RAPIDO_MS`, como en la web. Si tardó `FCM_LENTO_MS` o más, pudo ser un tiempo agotado y van a `dudosos`.
 *
 * `dudosos`: envíos que pudieron llegar sin que se confirmara. Con uno solo, quien llama NO reintenta aunque haya
 * `temporales`: se reintenta a la persona entera, y ese aparato podría sonar dos veces (la app ni siquiera lleva `tag` que
 * lo tape). No lanza: un fallo a medias no puede
 * parecer que no llegó a nadie, porque se mandaría dos veces a quien sí le llegó.
 */
export async function repartePush(a: {
  tokens: string[];
  /** El `platform` de cada token, que dice en qué dispositivo está (`marcaDeLaApp`). El que falte vale como sin dispositivo. */
  marcas?: Record<string, string | null | undefined>;
  subs: Sub[];
  msg: Mensaje;
  /** Id de la persona. Va cifrado en el aviso web (`avisos-web/destino-guardado.ts`). */
  para?: string;
  /** Sin callar el navegador del teléfono que ya tiene la app (`avisos-web/en-todos.ts`). */
  enTodos?: boolean;
  borraTokens?: (tokens: string[]) => PromiseLike<unknown>;
  borraSub?: (id: string) => PromiseLike<unknown>;
}): Promise<{ canal: "fcm" | "web" | "fcm+web" | null; enviados: number; temporales?: number; dudosos?: number }> {
  const { msg } = a;
  // A un dispositivo revocado, nada. Al que no se conoce, sin el texto privado. Se mira aquí y no al apuntarse: si lo revocan
  // justo mientras se apunta, la fila se queda, pero no recibe nada.
  const idDelToken = (t: string) => idDeLaMarca(a.marcas?.[t]), idDelNavegador = (s: Sub) => idDeLaMarca(s.endpoint.split("#")[1]);
  const trato = await tratoDeCada([...a.tokens.map(idDelToken), ...a.subs.map(idDelNavegador)]);
  const loQueLee = (id: string | null): { title: string; body: string } => {
    const como = trato(id);
    return como === "generico" ? AVISO_GENERICO : como === "neutro" ? msg.neutro ?? msg : msg;
  };
  const d = destinosDelPush({ tokens: a.tokens.filter((t) => trato(idDelToken(t)) !== "nada"), subs: a.subs.filter((s) => trato(idDelNavegador(s)) !== "nada"), fcmListo: fcmConfigured(), webListo: webListo(), enTodos: a.enTodos });
  let temporales = 0, dudosos = 0;
  const borra = async (f: () => PromiseLike<unknown> | undefined) => { try { await f(); } catch { console.error("[push] no se pudo borrar un registro muerto"); } };
  const porWeb = async (subs: Sub[]) => {
    const r = await Promise.all(subs.map(async (s) => {
      const { title, body } = loQueLee(idDelNavegador(s));
      const uno = await sendToSub(s, { title, body: recorta(body), url: msg.url, tag: msg.tag, ...(a.para ? { para: a.para } : {}) });
      if (uno.temporal) temporales++;
      if (uno.dudoso) dudosos++;
      const id = s.id;
      if (uno.gone && id) await borra(() => a.borraSub?.(id));
      return uno.ok;
    }));
    return r.filter(Boolean).length;
  };
  const aLosTelefonos = async (tokens: string[], { title, body }: { title: string; body: string }) => {
    const empezo = Date.now();
    const r = await sendPush(tokens, { title, body, data: msg.data }).catch(() => ({ sent: 0, dead: [] as string[] }));
    const sinConfirmar = Math.max(0, tokens.length - r.sent - r.dead.length);
    const tardo = Date.now() - empezo;
    // Igual que en la web: solo lo que falló rápido se reintenta. Entre medias no se repite (atascaría el barrido) ni es dudoso.
    if (tardo < FCM_RAPIDO_MS) temporales += sinConfirmar;
    else if (tardo >= FCM_LENTO_MS) dudosos += sinConfirmar;
    return r;
  };
  const porLaApp = async (tokens: string[]) => {
    const textos = [...new Set(tokens.map((t) => loQueLee(idDelToken(t))))];
    const r = await Promise.all(textos.map((texto) => aLosTelefonos(tokens.filter((t) => loQueLee(idDelToken(t)) === texto), texto)));
    return { sent: r.reduce((n, x) => n + x.sent, 0), dead: r.flatMap((x) => x.dead) };
  };
  const [fcm, web] = await Promise.all([d.tokens.length ? porLaApp(d.tokens) : { sent: 0, dead: [] as string[] }, porWeb(d.subs)]);
  if (fcm.dead.length) await borra(() => a.borraTokens?.(fcm.dead));
  // La app de Android ya no estaba (desinstalada): el navegador de ese teléfono, que se había callado por ella, sí avisa.
  const enviadosWeb = web + (d.reserva.length && !fcm.sent ? await porWeb(d.reserva) : 0);
  const canal = d.tokens.length && (fcm.sent || !enviadosWeb) ? (enviadosWeb ? "fcm+web" : "fcm") : d.subs.length || enviadosWeb ? "web" : null;
  return { canal, enviados: fcm.sent + enviadosWeb, ...(temporales ? { temporales } : {}), ...(dudosos ? { dudosos } : {}) };
}

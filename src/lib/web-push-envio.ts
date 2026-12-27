import webpush from "web-push";
import { endpointDePush } from "@/lib/clockin/endpoint-push";

/**
 * El envío de UN aviso Web Push a UNA suscripción (iPhone con el icono en la pantalla de inicio, Chrome, Edge, Firefox,
 * Safari). Vivía en `clockin/notify.ts`; lo usan ahora los avisos del hub y los de Time Tracker por `reparte-push.ts`.
 */
export type Sub = { id?: string; endpoint: string; p256dh: string; auth: string };

/** Un envío que no vuelve no puede quedarse colgado del cron entero. */
const PUSH_TIMEOUT_MS = 5000;
/** Lo que tarda como mucho un fallo que se puede reintentar sin quitarles el turno a los demás. */
export const FALLO_RAPIDO_MS = 1000;
/** Un aviso de ayer ya no sirve: el servicio de push lo guarda un día si el dispositivo está apagado, no cuatro semanas. */
const VIDA_DEL_AVISO_SEG = 24 * 3600;

let configurada = "";
/** ¿Se puede mandar Web Push? Sin claves, o con una clave mal pegada, no: nunca lanza. */
export function webListo(): boolean {
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const priv = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!pub || !priv) return false;
  if (configurada === pub + priv) return true;
  try {
    // Apple rechaza un `subject` que no sea un correo (mailto:) o una dirección https de verdad.
    webpush.setVapidDetails(process.env.VAPID_SUBJECT?.trim() || "https://ifloor.work", pub, priv);
    configurada = pub + priv;
    return true;
  } catch (e) {
    console.error("[web-push] las claves VAPID no valen:", (e as Error).message);
    return false;
  }
}

/**
 * ¿Hay que borrar esta suscripción? 404 y 410: ya no existe. Y la que se hizo con OTRA clave VAPID (las de agosto, de la
 * app de fichaje vieja): el servicio la rechaza siempre. Eso se reconoce por el motivo y nunca por un 400/403 a secas,
 * que también es lo que contestan cuando la clave del servidor está mal: borraría las de todo el mundo.
 */
export function suscripcionMuerta(status: number | undefined, cuerpo: unknown): boolean {
  if (status === 404 || status === 410) return true;
  if (status !== 400 && status !== 401 && status !== 403) return false;
  return /VapidPkHashMismatch|do not correspond to the credentials used to create the subscription/i.test(String(cuerpo ?? ""));
}

/**
 * Cómo salió un envío. `gone`: la suscripción está muerta, bórrala. `temporal`: falló por algo que pasa (un corte de red
 * sin respuesta, o un 5xx) y en menos de `FALLO_RAPIDO_MS`: vale la pena otro intento. Lo lento no se repite, porque el
 * barrido va de uno en uno y los de detrás se quedarían sin turno. Un 429 tampoco: a quien pide calma no se le insiste. Y
 * `dudoso`: se agotó el tiempo, así que pudo llegar; repetirlo podría ser un aviso doble. `estado`: el código del servicio
 * de push, o por qué no hubo código («invalida»: ni siquiera salió, porque la suscripción guardada no sirve para cifrar).
 */
export interface ResultadoDelEnvio { ok: boolean; gone: boolean; temporal?: boolean; dudoso?: boolean; estado?: number | "timeout" | "red" | "invalida" }

/** De un fallo de `web-push`, qué pasó. Sin código de respuesta, solo es de red lo que trae un `code` de Node que no sea del cifrado. */
function estadoDelFallo(e: unknown): NonNullable<ResultadoDelEnvio["estado"]> {
  const x = e as { statusCode?: number; code?: unknown; message?: string } | null;
  if (typeof x?.statusCode === "number") return x.statusCode;
  if (x?.code === "ETIMEDOUT" || /^(push|socket) timeout$/i.test(x?.message ?? "")) return "timeout";
  return typeof x?.code === "string" && !/^ERR_(CRYPTO|INVALID|OUT_OF_RANGE)/.test(x.code) ? "red" : "invalida";
}

/** Manda a una suscripción. Nunca lanza. Cada fallo deja UNA línea en el registro, sin nada de la persona ni del aviso. */
export async function sendToSub(sub: Sub, payload: { title: string; body: string; url?: string; tag?: string; /** Para quién es: el respaldo del toque solo vale en su sesión. */ para?: string }): Promise<ResultadoDelEnvio> {
  // Sin claves VAPID no se intenta siquiera: web-push sin firmar sale a la red igual y se queda esperando, y dentro del
  // cron el trabajo entero pasaba de dos segundos a no terminar nunca.
  if (!webListo()) return { ok: false, gone: false };
  // Auditoría 2026-12-14: nunca un POST a un endpoint que no sea de un servicio de push (se borra como muerta).
  // Se manda a la dirección normalizada y sin su marca (`#android…`), no a lo que haya en la base: hay filas de antes.
  const endpoint = endpointDePush(sub.endpoint)?.split("#")[0];
  if (!endpoint) return { ok: false, gone: true };
  let reloj: ReturnType<typeof setTimeout> | undefined;
  const empezo = Date.now();
  try {
    // Y aun con claves, un endpoint muerto no puede parar el reloj de los demás.
    await Promise.race([
      webpush.sendNotification(
        { endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        { TTL: VIDA_DEL_AVISO_SEG, urgency: "high", timeout: PUSH_TIMEOUT_MS },
      ),
      new Promise((_, reject) => { reloj = setTimeout(() => reject(new Error("push timeout")), PUSH_TIMEOUT_MS); }),
    ]);
    return { ok: true, gone: false };
  } catch (e) {
    // Un tiempo agotado NO es una suscripción muerta: perder la de alguien por un hipo de red es peor que dejarla.
    const estado = estadoDelFallo(e);
    const gone = typeof estado === "number" && suscripcionMuerta(estado, (e as { body?: unknown }).body);
    // Solo el servicio, nunca la ruta: la dirección completa es la llave para mandarle avisos a ese aparato.
    console.error(`[web-push] ${new URL(endpoint).host} ${estado}${gone ? " (muerta: se borra)" : ""}`);
    const pasa = estado === "red" || (typeof estado === "number" && estado >= 500);
    return { ok: false, gone, temporal: pasa && Date.now() - empezo < FALLO_RAPIDO_MS, ...(estado === "timeout" ? { dudoso: true } : {}), estado };
  } finally {
    clearTimeout(reloj);
  }
}

/**
 * Avisos del hub en la web: qué puede hacer ESTE dispositivo. Todo puro, para probar cada caso sin un iPhone delante.
 *
 * La regla de Apple (developer.apple.com «Sending web push notifications…», webkit.org/blog/13878): en iPhone y iPad hace
 * falta iOS 16.4, que el sitio esté en la pantalla de inicio y abierto desde ese icono, y que el permiso se pida al tocar
 * un botón. En una pestaña normal no existe, tampoco en Chrome o Edge para iPhone (usan el mismo motor).
 */
export type EstadoDeAvisos =
  | "oculto"        // app de Android, app de escritorio, vista móvil del admin, o sin clave del servidor
  | "suplantando"   // «Cambiar usuario»: el dispositivo es del admin, no de la otra persona
  | "ensenanza"     // modo enseñanza: no se guarda nada
  | "ios-viejo"
  | "ios-pestana"
  | "sin-soporte"
  | "bloqueado"
  | "apagado"
  | "encendido";

export type Plataforma = "ios" | "android" | "computadora";
export type NavegadorIos = "safari" | "chrome" | "otro";

export interface Dispositivo {
  /** Hay una clave VAPID pública válida en este build. */
  clave: boolean;
  appAndroid: boolean;
  appEscritorio: boolean;
  enMarco: boolean;
  suplantando: boolean;
  ensenanza: boolean;
  plataforma: Plataforma;
  versionIos: [number, number] | null;
  /** Abierta desde el icono (instalada), no en una pestaña. */
  instalada: boolean;
  /** El navegador tiene service worker, PushManager y Notification. */
  soporta: boolean;
  permiso: "default" | "granted" | "denied";
  /** Este dispositivo está suscrito, con la clave de ahora, y guardado a nombre de quien entró. */
  suscrito: boolean;
}

export function estadoDeAvisos(d: Dispositivo): EstadoDeAvisos {
  if (!d.clave || d.appAndroid || d.appEscritorio || d.enMarco) return "oculto";
  if (d.suplantando) return "suplantando";
  if (d.ensenanza) return "ensenanza";
  if (d.plataforma === "ios") {
    if (d.versionIos && iosSinPush(d.versionIos)) return "ios-viejo";
    if (!d.instalada) return "ios-pestana";
  }
  if (!d.soporta) return "sin-soporte";
  if (d.permiso === "denied") return "bloqueado";
  return d.permiso === "granted" && d.suscrito ? "encendido" : "apagado";
}

/** La tarjeta de la portada solo sale cuando la persona puede hacer algo: encender, o seguir los pasos del iPhone. */
export function saleLaTarjeta(estado: EstadoDeAvisos, cerradaHasta: string | null, ahora: number): boolean {
  if (estado !== "apagado" && estado !== "ios-pestana") return false;
  const hasta = Number(cerradaHasta);
  return !(Number.isFinite(hasta) && hasta > ahora);
}
export const DIAS_CERRADA = 30;

const iosSinPush = ([mayor, menor]: [number, number]) => mayor < 16 || (mayor === 16 && menor < 4);

/** El iPad se presenta como un Mac; lo delata la pantalla táctil. */
export function plataformaDe(ua: string, puntosTactiles = 0): Plataforma {
  if (/\b(iPhone|iPad|iPod)\b/.test(ua) || (/\bMacintosh\b/.test(ua) && puntosTactiles > 1)) return "ios";
  return /\bAndroid\b/.test(ua) ? "android" : "computadora";
}

/**
 * La versión de iOS, o null si no se sabe. Desde iOS 26 Safari congela «iPhone OS 18_x» en su agente, y el número bueno
 * va en `Version/26.0`: vale el mayor de los dos.
 */
export function versionDeIos(ua: string): [number, number] | null {
  const vistas = [/\bOS (\d+)_(\d+)/.exec(/Macintosh/.test(ua) ? "" : ua), /\bVersion\/(\d+)\.(\d+)/.exec(ua)]
    .flatMap((m): [number, number][] => (m ? [[Number(m[1]), Number(m[2])]] : []));
  return vistas.sort((a, b) => b[0] - a[0] || b[1] - a[1])[0] ?? null;
}

export function navegadorIos(ua: string): NavegadorIos {
  if (/\bCriOS\//.test(ua)) return "chrome";
  if (/\b(EdgiOS|FxiOS|GSA|OPiOS|OPT|DuckDuckGo|FBAN|FBAV|Instagram|WhatsApp|Line)\b/.test(ua)) return "otro";
  return /\bSafari\//.test(ua) ? "safari" : "otro";
}

/** La clave pública VAPID (base64url de 65 bytes que empiezan por 4), o null: sin ella no se ofrece nada. */
export function clavePublica(cruda: string | null | undefined): Uint8Array<ArrayBuffer> | null {
  const s = (cruda ?? "").trim();
  if (!/^[A-Za-z0-9_-]{87}=?$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/=$/, "").replace(/-/g, "+").replace(/_/g, "/") + "=");
    const b = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b.length === 65 && b[0] === 4 ? b : null;
  } catch {
    return null;
  }
}

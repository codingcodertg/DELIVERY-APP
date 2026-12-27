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

/** La tarjeta solo sale cuando la persona puede hacer algo: encender, desbloquear, o seguir los pasos del iPhone. */
export function saleLaTarjeta(estado: EstadoDeAvisos, cerradaHasta: string | null, ahora: number): boolean {
  if (estado !== "apagado" && estado !== "ios-pestana" && estado !== "bloqueado") return false;
  const hasta = Number(cerradaHasta);
  return !(Number.isFinite(hasta) && hasta > ahora);
}
export const DIAS_CERRADA = 30;
/** Dónde se apunta la ✕. La de «bloqueado» va aparte: quien cerró «encender» no sabe todavía que quedaron bloqueadas. */
export const claveDeCerrada = (estado: EstadoDeAvisos): string => "rtg_avisos_web_tarjeta" + (estado === "bloqueado" ? "_bloqueado" : "");

// ---- Tocar un aviso: qué hace cada pestaña abierta (lo pregunta `public/avisos-sw.js`) ----

// Regla única de rutas de aviso (servidor, estado.ts y avisos-sw.js): de este origen, y ningún segmento del pathname, ya decodificado y en minúsculas, es exactamente «api» o «auth»; si no vale, «/».
export function rutaDelAviso(url: unknown, origen: string): string {
  try {
    const u = new URL(String(url || "/"), origen);
    if (u.origin !== origen || decodeURIComponent(u.pathname).toLowerCase().split("/").some((s) => s === "api" || s === "auth")) return "/";
    if (u.pathname.startsWith("//")) return "/"; // «/.//otro.com» queda en «//otro.com», que ya es otro sitio
    return u.pathname + u.search + u.hash;
  } catch {
    return "/";
  }
}

/**
 * - `exacta`: ya está ahí; basta con enfocarla.
 * - `aqui`: es la misma pantalla con otra conversación u otra orden, y cambia sin recargar.
 * - `menu`: está en el menú del hub, que no tiene nada que perder.
 * - `no`: se abre aparte.
 */
export type LoQuePuede = "exacta" | "aqui" | "menu" | "no";
/** Las pantallas que hacen caso a su dirección cuando cambia sin recargar. En otra, moverse no enseñaría nada. */
const OYEN_SU_DIRECCION = ["/", "/home/chat"];

/**
 * ¿Se puede mover esta pantalla sin perder nada? `foco` es `document.activeElement`: al tocar un aviso la ventana no tiene
 * el foco y `:focus` no encuentra el campo donde se estaba escribiendo. El chat guarda sus borradores al cambiar de
 * conversación; un diálogo abierto o un mensaje en edición (`chatOcupado`), no.
 */
export function pantallaLibre(p: {
  pathname: string; recargable: boolean; chatOcupado: boolean;
  foco: { tagName: string; isContentEditable?: boolean; value?: string } | null;
}): boolean {
  if (p.pathname === "/home/chat") return !p.chatOcupado;
  if (!p.recargable) return false;
  if (!p.foco) return true;
  if (p.foco.isContentEditable || p.foco.tagName === "SELECT") return false;
  return !(/^(INPUT|TEXTAREA)$/.test(p.foco.tagName) && !!p.foco.value);
}

/** `libre`: aquí no hay nada a medias. */
export function queHaceEstaPestana(ruta: string, aqui: { pathname: string; search: string }, libre: boolean): LoQuePuede {
  const d = new URL(ruta, "https://x");
  if (d.pathname === aqui.pathname && d.search === aqui.search) return "exacta";
  if (!libre) return "no";
  if (d.pathname === aqui.pathname && OYEN_SU_DIRECCION.includes(d.pathname)) return "aqui";
  return aqui.pathname === "/home" ? "menu" : "no";
}

/** ¿Deja un paso atrás? Otra pantalla u otra conversación, sí; otro mensaje de la misma, u otra orden, no. */
export function dejaPaso(ruta: string, aqui: { pathname: string; search: string }): boolean {
  const d = new URL(ruta, "https://x");
  return d.pathname !== aqui.pathname || d.searchParams.get("c") !== new URLSearchParams(aqui.search).get("c");
}

const iosSinPush = ([mayor, menor]: [number, number]) => mayor < 16 || (mayor === 16 && menor < 4);

/** El iPad se presenta como un Mac; lo delata la pantalla táctil. */
export function plataformaDe(ua: string, puntosTactiles = 0): Plataforma {
  if (/\b(iPhone|iPad|iPod)\b/.test(ua) || (/\bMacintosh\b/.test(ua) && puntosTactiles > 1)) return "ios";
  return /\bAndroid\b/.test(ua) ? "android" : "computadora";
}

/** Safari en un Mac: el permiso no se cambia junto a la dirección, sino en sus Ajustes. Un iPad también dice «Macintosh». */
export function esSafariDeMac(ua: string, puntosTactiles = 0): boolean {
  return /\bMacintosh\b/.test(ua) && puntosTactiles <= 1 && /\bVersion\/[\d.]+.*\bSafari\//.test(ua) && !/\b(Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS)\//.test(ua);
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

import P from "../../../desktop/pestanas.js";
import { DELIVERIES_CARD } from "@/lib/constants";
import { partesDeRuta } from "@/lib/ayuda-ubicacion";
import { isApiPath, isStaticFile } from "@/lib/route-guard";

/**
 * Las pestañas dentro de la web: lo que decide, sin DOM. Las reglas (máximo 6, la principal fija, el orden, lo que se guarda)
 * son las de la app de Windows, del mismo fichero: `desktop/pestanas.js`. Aquí solo está lo propio del navegador.
 */
export interface Pestana { id: number; url: string; principal?: boolean; dormida: boolean }
export interface Estado { pestanas: Pestana[]; activa: number; sig: number }
export interface Guardado { urls: string[]; activa: number }

export const {
  LIMITE, nueva, cerrar, activar, mover, actualiza, paraGuardar, desdeGuardado,
} = P as unknown as {
  LIMITE: number;
  nueva(e: Estado, url: string, o?: { activar?: boolean; junto?: number | null; ahora?: number }): { estado: Estado; id: number | null; lleno: boolean };
  cerrar(e: Estado, id: number): Estado;
  activar(e: Estado, id: number, ahora?: number): Estado;
  mover(e: Estado, id: number, destino: number): Estado;
  actualiza(e: Estado, id: number, cambios: Partial<Pestana>): Estado;
  paraGuardar(e: Estado): Guardado;
  desdeGuardado(guardado: unknown, esNuestro: (u: string) => boolean, inicio: string): Estado;
};

export const RUTA_PESTANAS = "/pestanas";
export const INICIO = "/home";
/** Este navegador: «1» encendidas, «pausa» mientras se está en otra cuenta. Lo que manda es la fila de la persona. */
export const CLAVE_ENCENDIDAS = "rtg_pestanas_web";
/** La hora del último latido del marco abierto. Con uno vivo, otra ventana del navegador se abre como siempre. */
export const CLAVE_VIVO = "rtg_pestanas_vivo";
/** sessionStorage: esta ventana es la del marco, también tras recargar o recuperarse de un cierre a lo bruto. */
export const CLAVE_AQUI = "rtg_pestanas_aqui";
/** Más que el minuto al que el navegador frena los relojes de una ventana de fondo. */
export const VIVO_MS = 3 * 60_000;
export const claveDeLista = (userId: string): string => `rtg_pestanas_lista_${userId}`;

/** Lo que nunca va dentro de una pestaña: sin sesión, público, el propio marco. También lo usa el guion del `<head>`. */
export const SIN_PESTANA = "^/(login|auth|entrar|reset-password|change-password|no-access|device-blocked|web-blocked|unsubscribe|tarjeta|posada|privacidad|privacy|monitoring|pestanas|track/.+)(/|$)";
const sinPestana = new RegExp(SIN_PESTANA);
/** Donde acaba una página cuya sesión se cerró o se bloqueó: ahí se deja el marco entero. */
const FUERA = /^\/(login|entrar|reset-password|change-password|no-access|device-blocked|web-blocked)(\/|$)/;

/** Una página nuestra que puede vivir en una pestaña. `url` absoluta. */
export function esPaginaNuestra(url: string, origen: string): boolean {
  try {
    const u = new URL(url);
    return u.origin === origen && !sinPestana.test(u.pathname) && !isApiPath(u.pathname) && !isStaticFile(u.pathname);
  } catch { return false; }
}

export const sacaDelMarco = (pathname: string): boolean => FUERA.test(pathname);

/**
 * Las pestañas al abrir: las guardadas, y delante la dirección con la que se entró. `/home` es «abrir la app»: si no era una
 * de las guardadas, se vuelve a la que estaba delante. Otra dirección (un enlace) va a su pestaña, o a una nueva; con las
 * seis llenas, a la que estaba delante.
 */
export function alAbrir(guardado: unknown, ir: string, origen: string, ahora = 0): Estado {
  const inicio = origen + INICIO;
  const e = desdeGuardado(guardado, (u) => esPaginaNuestra(u, origen), inicio);
  const url = origen + ir;
  const ya = e.pestanas.find((p) => p.url === url);
  if (ya) return activar(e, ya.id, ahora);
  if (ir === INICIO || !esPaginaNuestra(url, origen)) return activar(e, e.activa, ahora);
  const n = nueva(e, url, { ahora });
  return n.lleno ? activar(actualiza(e, e.activa, { url }), e.activa, ahora) : n.estado;
}

/** El nombre de una pestaña, por su dirección: se sabe antes de que cargue, y no depende del título de la página. */
export function nombreDePestana(url: string, lang: "en" | "es"): string {
  let ruta = url;
  try { const u = new URL(url); ruta = u.pathname + u.search; } catch { /* ya era una ruta */ }
  const camino = ruta.split(/[?#]/)[0];
  if (camino === "/home") return lang === "es" ? "Inicio" : "Home";
  const partes = partesDeRuta(ruta).partes.map((p) => p[lang]);
  if (camino === "/") return lang === "es" ? DELIVERIES_CARD.label_es : DELIVERIES_CARD.label_en;
  const deEntregas = partesDeRuta("/").partes[0][lang];
  const [app, ...pantalla] = partes;
  // La portada de una app se llama como la app; lo demás, primero la pantalla, que es lo que cabe.
  if (!pantalla.length || camino.split("/").filter(Boolean).length === 1 && app !== deEntregas) return app;
  const sola = app === deEntregas || camino.startsWith("/home/");
  return sola ? pantalla.join(" · ") : `${pantalla.join(" · ")} · ${app}`;
}

export type DestinoDeEnlace = "nada" | "pestana" | "fondo" | "navegador";
/**
 * Qué se hace con un clic en un enlace dentro de una pestaña. «nada»: lo de siempre. «pestana» y «fondo»: otra pestaña del
 * marco. «navegador»: una pestaña del navegador, porque esa página no se deja poner en un marco (la entrada de Microsoft).
 */
export function queHaceElEnlace(a: {
  href: string; origen: string; target: string; descarga: boolean; boton: number; ctrl: boolean; shift: boolean; alt: boolean;
}): DestinoDeEnlace {
  if (a.descarga || a.shift || a.alt || a.boton > 1) return "nada";
  let u: URL;
  try { u = new URL(a.href); } catch { return "nada"; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "nada";
  const deFondo = a.ctrl || a.boton === 1;
  const otra = deFondo || (a.target !== "" && a.target !== "_self");
  if (esPaginaNuestra(a.href, a.origen)) return !otra ? "nada" : deFondo ? "fondo" : "pestana";
  if (otra) return "nada";
  return u.origin !== a.origen || /^\/api\/.*\/connect$/.test(u.pathname) ? "navegador" : "nada";
}

export type Puerta = "marco" | "pausa" | "apagado";
/** La puerta del marco, en el servidor. Solo cambia cómo se ve: cada página de dentro comprueba lo suyo. */
export function puertaDelMarco(a: { rol: string | null | undefined; suplantando: boolean; encendidas: boolean | null }): Puerta {
  if (a.rol !== "admin" || a.suplantando || a.encendidas === null) return "pausa";
  return a.encendidas ? "marco" : "apagado";
}

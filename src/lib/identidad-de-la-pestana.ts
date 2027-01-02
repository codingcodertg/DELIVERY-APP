import { destinoDeLaApp } from "@/lib/boton-general";
import { esPestana, ventanaDeArriba } from "@/lib/mobile-preview";
import { quienEs } from "@/lib/practica/fetch-de-practica";
import { isPublicPath } from "@/lib/route-guard";

// ============================================================
// Todas las pestañas son de la misma persona (2026-12-27).
//
// La sesión es una cookie, común a todo el navegador. Al cambiar de usuario en una pestaña, las demás se quedaban con la
// pantalla de antes y la sesión de ahora: lo que se guardara ahí salía a nombre de otra persona. Y al cerrar sesión seguían
// enseñando los datos. Cada página recuerda de quién era la sesión al cargar y la compara con la cookie, aquí mismo, sin
// preguntar a la base:
//   · antes de CADA escritura. Si ya no es la misma, la escritura no sale. Es lo que protege, avise alguien o no;
//   · cuando el navegador dice que la cookie cambió, cuando otra página avisa de que cargó, y al volver a la pestaña.
// Si cambió, la página se tapa entera y se recarga: a la portada de su app, o a entrar si ya no hay nadie.
//
// Con las pestañas de dentro de la web (`/pestanas`) tapa y se va el marco, una vez. Cada pestaña solo deja de escribir.
//
// Por el canal no viaja quién es: solo «compruébalo». Una página pública (entrar, el enlace de un cliente) no es de nadie.
// ============================================================

/** Un id, `null` sin sesión, `undefined` si no se pudo leer (entonces no se decide nada). */
export type Identidad = string | null | undefined;

/** La cookie de sesión de supabase-js, por el proyecto (`sb-<ref>-auth-token`). */
export function claveDeLaSesion(): string | null {
  try { return `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0]}-auth-token`; } catch { return null; }
}

export function identidadDeLaCookie(cookies: string, clave: string): Identidad {
  const trozos: { n: number; valor: string }[] = [];
  for (const c of cookies.split(/;\s*/)) {
    const igual = c.indexOf("=");
    const nombre = c.slice(0, igual);
    if (igual < 0 || (nombre !== clave && !nombre.startsWith(clave + "."))) continue;
    const n = nombre === clave ? 0 : Number(nombre.slice(clave.length + 1));
    if (Number.isInteger(n) && c.length > igual + 1) trozos.push({ n, valor: c.slice(igual + 1) });
  }
  if (!trozos.length) return null;
  try {
    const junto = decodeURIComponent(trozos.sort((x, y) => x.n - y.n).map((t) => t.valor).join(""));
    const texto = junto.startsWith("base64-") ? atob(junto.slice(7).replace(/-/g, "+").replace(/_/g, "/")) : junto;
    const token = /"access_token"\s*:\s*"([^"]+)"/.exec(texto)?.[1];
    return (token && quienEs(new Headers({ authorization: `Bearer ${token}` }))) || undefined;
  } catch { return undefined; }
}

/**
 * ¿Sigue siendo de quien era? `adopta`: la página no era de nadie, y pasa a ser de quien esté. Es el caso de entrar: esa
 * pantalla sigue a la app sin recargarse.
 */
export function comparaIdentidad(p: { nacio: Identidad; ahora: Identidad; publica: boolean }): "igual" | "adopta" | "cambio" {
  if (p.ahora === undefined || p.ahora === p.nacio) return "igual";
  return p.publica || p.nacio === null || p.nacio === undefined ? "adopta" : "cambio";
}

/** Dónde se recarga: a la portada de la app, que rebota sola a quien no puede entrar; o a entrar, y luego donde estaba. */
export function aDondeTrasElCambio(ahora: Identidad, ruta: string, busqueda = ""): string {
  return ahora === null ? `/login?next=${encodeURIComponent(ruta + busqueda)}` : destinoDeLaApp(ruta);
}

export const escribe = (metodo: string | undefined): boolean => !/^(GET|HEAD|OPTIONS)$/i.test(metodo || "GET");

const CANAL = "rtg-identidad";
const YO = Math.random().toString(36).slice(2);
type Mensaje = { t: "comprueba" | "pregunta" | "ocupada"; de: string };

let tapada = false;
export const pestanaTapada = (): boolean => tapada;

/** Tapa la página con un <dialog> modal: queda encima de todo, y lo de debajo no se ve, no se pulsa ni se escribe. */
function tapa(hayAlguien: boolean, sigue: () => void) {
  const es = document.documentElement.lang === "es";
  const d = document.createElement("dialog");
  d.setAttribute("data-identidad-cambiada", "");
  d.style.cssText = "position:fixed;inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;border:0;padding:24px;box-sizing:border-box;background:#152238;color:#fff;font:16px/1.5 system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center";
  const pon = (etiqueta: "h2" | "p" | "button", texto: string, css: string) => {
    const e = document.createElement(etiqueta);
    e.textContent = texto; e.style.cssText = css;
    d.append(e);
    return e;
  };
  pon("h2", hayAlguien ? (es ? "Cambió el usuario" : "The user changed") : (es ? "Se cerró la sesión" : "You were signed out"), "margin:0;font-size:22px;color:#fff");
  pon("p", hayAlguien
    ? (es ? "Esta pestaña se está actualizando. Lo que no estaba guardado aquí no se guardó." : "This tab is updating. Anything not saved here was not saved.")
    : (es ? "Entra otra vez para seguir. Lo que no estaba guardado aquí no se guardó." : "Sign in again to continue. Anything not saved here was not saved."), "margin:0;max-width:420px");
  pon("button", es ? "Continuar" : "Continue", "margin-top:8px;padding:10px 22px;border:0;border-radius:8px;background:#f59e0b;color:#152238;font:600 16px system-ui,sans-serif;cursor:pointer").addEventListener("click", sigue);
  document.documentElement.append(d);
  d.addEventListener("cancel", (e) => e.preventDefault());
  d.addEventListener("close", () => d.showModal());
  d.showModal();
}

/** Una vez por página, antes de que pinte nada. No hace ninguna petición. */
export function vigilaLaIdentidad(clave: string): void {
  let leida: { cookies: string; id: Identidad } | null = null;
  const ahora = (): Identidad => {
    const cookies = document.cookie;
    if (leida?.cookies !== cookies) leida = { cookies, id: identidadDeLaCookie(cookies, clave) };
    return leida.id;
  };
  let nacio = ahora();

  // El marco de las pestañas enseña la dirección de la de delante: aunque sea pública, él siempre es de alguien.
  const esElMarco = window.location.pathname === "/pestanas";
  const enUnaPestana = esPestana(ventanaDeArriba(window));
  let avisa = () => {};

  const vete = () => window.location.replace(aDondeTrasElCambio(ahora(), window.location.pathname, window.location.search));
  /** ¿Sigue bien? Si no, la tapa y la recarga. */
  const comprueba = (): boolean => {
    if (tapada) return false;
    const id = ahora();
    const que = comparaIdentidad({ nacio, ahora: id, publica: !esElMarco && isPublicPath(window.location.pathname) });
    if (que === "igual") return true;
    if (que === "adopta") {
      nacio = id;
      // Entraron en otra pestaña: la que esperaba detrás en la pantalla de entrar entra también.
      if (id && window.location.pathname === "/login" && document.hidden) window.location.reload();
      return true;
    }
    tapada = true;
    if (enUnaPestana) { avisa(); return false; }
    tapa(id !== null, vete);
    // A la vista, un momento para leerlo. Detrás, cada una en el suyo.
    setTimeout(vete, document.hidden ? 200 + Math.random() * 2800 : 1500);
    return false;
  };

  // Lo que protege de verdad: ninguna escritura sale con la sesión de otra persona. Se mira en el momento de mandarla.
  const real = window.fetch;
  window.fetch = function conIdentidad(entrada: RequestInfo | URL, opciones?: RequestInit) {
    const metodo = opciones?.method ?? (entrada instanceof Request ? entrada.method : "GET");
    if (!escribe(metodo) || comprueba()) return real.call(window, entrada, opciones);
    const message = document.documentElement.lang === "es" ? "Cambió el usuario: no se guardó." : "The user changed: not saved.";
    return Promise.resolve(new Response(JSON.stringify({ code: "IDENTIDAD", message, error: message, details: null, hint: null }), { status: 403, headers: { "content-type": "application/json" } }));
  } as typeof window.fetch;
  if (typeof navigator.sendBeacon === "function") {
    const manda = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, datos) => comprueba() && manda(url, datos);
  }
  // Tapada se va sin preguntar «¿salir sin guardar?»: quedarse no serviría. Se apunta antes que nadie, así que manda.
  window.addEventListener("beforeunload", (e) => { if (tapada) e.stopImmediatePropagation(); }, { capture: true });

  (window as { cookieStore?: EventTarget }).cookieStore?.addEventListener("change", () => comprueba());
  window.addEventListener("focus", () => comprueba());
  window.addEventListener("pageshow", () => comprueba());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) comprueba(); });
  if (typeof BroadcastChannel === "undefined") return;
  const canal = new BroadcastChannel(CANAL);
  canal.onmessage = (e) => { if ((e.data as Mensaje)?.t === "comprueba") comprueba(); };
  avisa = () => canal.postMessage({ t: "comprueba", de: YO } satisfies Mensaje);
  // Cambiar de usuario, salir y entrar acaban siempre en una carga: con avisar al cargar basta, venga de donde venga.
  avisa();
}

/** Esta página contesta si tiene algo a medias. */
export function contestaSiEstaOcupada(ocupada: () => boolean): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const canal = new BroadcastChannel(CANAL);
  canal.onmessage = (e) => {
    const m = e.data as Mensaje;
    if (m?.t === "pregunta" && m.de !== YO && ocupada()) canal.postMessage({ t: "ocupada", de: YO } satisfies Mensaje);
  };
  return () => canal.close();
}

/** ¿Alguna otra pestaña tiene algo sin guardar? Se pregunta antes de cambiar de usuario. Una que no conteste cuenta como que no. */
export function otraTieneAlgoSinGuardar(esperaMs = 300): Promise<boolean> {
  if (typeof BroadcastChannel === "undefined") return Promise.resolve(false);
  return new Promise((listo) => {
    const canal = new BroadcastChannel(CANAL);
    const acaba = (si: boolean) => { clearTimeout(reloj); canal.close(); listo(si); };
    const reloj = setTimeout(() => acaba(false), esperaMs);
    canal.onmessage = (e) => { if ((e.data as Mensaje)?.t === "ocupada") acaba(true); };
    canal.postMessage({ t: "pregunta", de: YO } satisfies Mensaje);
  });
}

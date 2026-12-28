import { rutaDelAviso, type LoQuePuede } from "@/lib/avisos-web/estado";
import { versionDeEscritorio, versionMenor } from "@/lib/desktop-version";
import { debeCerrarSesion, ultimoCortePasado } from "@/lib/session-cutoff";

/**
 * Los avisos en la app de escritorio de Windows: lo que decide la página. Sin React y con todo por parámetro.
 *
 * El servidor emite el aviso al tema privado de la persona (`avisos-escritorio/servidor.ts`) y UNA página de la app, la que
 * tiene el candado, lo pinta con `new Notification`, que en Electron sale como aviso de Windows con su sonido.
 */
export const EVENTO_DE_AVISO = "aviso";
/** El candado (`navigator.locks`) y el canal entre las páginas de la app. */
export const CANDADO = "rtg-avisos-escritorio";
export const CANAL = "rtg-avisos-escritorio";

/** ¿Es iFloor para Windows? El cliente de Time Tracker (`ttDesktop`) es otra app y no entra. */
export function esIFloorDeEscritorio(w: { ttDesktop?: unknown; navigator?: { userAgent?: string | null } | null } | null | undefined): boolean {
  return !!w && !w.ttDesktop && /\b(RTGHub|RDZHub)\/\S/.test(w.navigator?.userAgent ?? "");
}

export interface Aviso { titulo: string; cuerpo: string; ruta: string; tag: string }

const texto = (x: unknown, largo: number) => (typeof x === "string" ? x.replace(/\p{Cc}+/gu, " ").trim().slice(0, largo) : "");

/** Lo que llegó por el tema, con solo lo que se conoce: texto plano y una ruta de este mismo sitio. */
export function leeAviso(x: unknown, origen: string): Aviso | null {
  if (!x || typeof x !== "object") return null;
  const a = x as Record<string, unknown>;
  const titulo = texto(a.t, 120), cuerpo = texto(a.b, 180);
  if (!titulo && !cuerpo) return null;
  return { titulo: titulo || "iFloor", cuerpo, ruta: rutaDelAviso(typeof a.u === "string" ? a.u : "/", origen), tag: texto(a.g, 120) };
}

/** Un envío que se reintenta emite otra vez lo mismo. Pasado este rato, el mismo texto es un aviso nuevo. */
export const REPETIDO_MS = 10 * 60_000;
export function creaRepetidos(ahora: () => number = Date.now) {
  const vistos = new Map<string, number>();
  return (a: Aviso): boolean => {
    const t = ahora();
    for (const [k, cuando] of vistos) if (t - cuando >= REPETIDO_MS) vistos.delete(k);
    const k = JSON.stringify([a.tag, a.ruta, a.titulo, a.cuerpo]);
    if (vistos.has(k)) return true;
    vistos.set(k, t);
    return false;
  };
}

/** Cuándo se abrió esta sesión: el `amr` de su token. No cambia al renovarlo. */
export function sesionAbiertaEn(token: string): Date | null {
  try {
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { amr } = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4))) as { amr?: { timestamp?: unknown }[] };
    const horas = (Array.isArray(amr) ? amr : []).map((e) => Number(e?.timestamp)).filter((n) => Number.isFinite(n) && n > 0);
    return horas.length ? new Date(Math.min(...horas) * 1000) : null;
  } catch {
    return null;
  }
}

/**
 * ¿Se puede enseñar ahora a `yo`? Sin sesión no hay avisos, y a las 20:00 la sesión se cierra (D-248): entre esa hora y que la
 * página llegue a /login puede entrar un aviso, y tampoco sale. `exento` es lo que ya se sabía: aquí no se pregunta.
 */
export async function sePuedeEnsenar(p: {
  yo: string; sesion: () => Promise<{ id: string; token: string } | null | undefined>; exento: () => boolean | null; ahora?: Date;
}): Promise<boolean> {
  const s = await p.sesion();
  if (!s || s.id !== p.yo) return false;
  if (!debeCerrarSesion({ sesionCreadaEn: sesionAbiertaEn(s.token), ahora: p.ahora })) return true;
  return p.exento() === true;
}

/**
 * ¿Se puede preguntar ya si está exento? Pasado el corte la pregunta cierra la sesión de quien no lo está
 * (`use-cutoff-exempt.ts`), y un aviso de fondo no puede hacer eso. Antes del corte sí; después, solo en una página que cargó
 * después: esa ya pasó por la misma puerta al abrirse.
 */
export function puedePreguntarExencion(p: { token: string; cargadaEn: number; ahora?: Date }): boolean {
  if (!debeCerrarSesion({ sesionCreadaEn: sesionAbiertaEn(p.token), ahora: p.ahora })) return true;
  const corte = ultimoCortePasado(p.ahora);
  return !!corte && p.cargadaEn > corte.getTime();
}

// ---- Tocarlo ----

/** Desde esta versión la app saca su ventana al frente si se lo pide la página: abrir una ventana con este nombre, que no se
 *  llega a abrir (`desktop/bandeja.js`). También es la que sigue avisando con la ventana cerrada. */
export const ESCRITORIO_CON_BANDEJA = "1.7.7";
export const AL_FRENTE = "rtg-al-frente";
export function conBandeja(userAgent: string): boolean {
  const v = versionDeEscritorio(userAgent);
  return v !== null && !versionMenor(v, ESCRITORIO_CON_BANDEJA);
}

/** Lo que contesta cada página de la app: si la ventana está delante con ella a la vista, y si puede enseñar esa ruta. */
export interface Respuesta { id: string; delante: boolean; puede: LoQuePuede }

/**
 * Quién abre lo que se tocó. Una página que esté DELANTE y pueda ir sin perder nada (la misma regla que el navegador,
 * `queHaceEstaPestana`); si no hay, `null`: una ventana aparte. Una página que no está delante no sirve aunque pueda: según el
 * código de Electron 33 no puede sacar su ventana al frente (hasta la 1.7.7, ver `conBandeja`), y se quedaría minimizada con la pantalla ya abierta.
 */
export function quienAbre(r: readonly Respuesta[]): string | null {
  for (const p of ["exacta", "aqui", "menu"] as const) {
    const una = r.find((x) => x.delante && x.puede === p);
    if (una) return una.id;
  }
  return null;
}

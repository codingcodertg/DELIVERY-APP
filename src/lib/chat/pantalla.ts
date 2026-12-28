/**
 * iFloor Chat · COMPARTIR PANTALLA: lo que comparten el navegador y la ruta `/api/chat/pantalla`.
 *
 * El vídeo va directo de un aparato a otro (WebRTC). Por aquí solo pasan los avisos para encontrarse: el navegador los manda a la
 * ruta, que comprueba que los dos son miembros, y llegan por el tema privado de cada persona (441). Nada se guarda: que alguien
 * comparte se sabe porque su página LATE; sin latido, se da por terminado.
 */
export const API_PANTALLA = "/api/chat/pantalla";
export const EVENTO_DE_PANTALLA = "pantalla";
/** Cada persona que mira es una copia que codifica y sube la computadora de quien presenta. */
export const MAXIMO_MIRANDO = 4;
export const BITS_POR_SEGUNDO = 1_500_000;
export const CUADROS_POR_SEGUNDO = 15;
export const LATIDO_MS = 15_000;
export const CADUCA_MS = 60_000;
export const LARGO_MAXIMO_DE_SDP = 24_000;
/** Lo que dura una credencial del relevo. Corta: si se acaba a mitad, quien mira vuelve a conectar con otra. */
export const RELEVO_SEG = 60 * 60;
/** Hasta cuándo la reutiliza la misma página: a la que se empieza a usar le queda al menos la mitad. */
export const RELEVO_SE_REUSA_MS = (RELEVO_SEG * 1000) / 2;
/** Para que cada aparato sepa su dirección de salida. Público y gratis; no pasa vídeo por ahí. */
export const STUN: RTCIceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];

/** Lo que se dicen quien presenta y quien mira. `i`: el intento, para no mezclar una respuesta vieja con uno nuevo. */
export type Dato =
  | { k: "quiero"; i: number; relevo?: 1 }
  | { k: "oferta"; i: number; sdp: string }
  | { k: "respuesta"; i: number; sdp: string }
  | { k: "lleno"; i: number }
  | { k: "adios" };
/**
 * `c` conversación, `s` esta vez que se comparte, `p` la página, `d` desde cuándo (ms). `s` y `d` los pone el SERVIDOR en el primer
 * latido, que va sin `pase`; los demás llevan el pase firmado del anterior, y con él se sabe de quién es el turno.
 */
export type PedidoDePantalla =
  | { accion: "latido"; c: string; p: string; pase?: string }
  | { accion: "cierra"; c: string; pase: string }
  | { accion: "senal"; c: string; s: string; para: string; de: string; a: string | null; dato: Dato }
  | { accion: "relevo"; c: string; pase: string };
/** `relevo`: el pase para pedir el relevo, el mismo que llega a los demás en la `abierta`. */
export interface RespuestaDePantalla { miembros?: string[]; s?: string; d?: number; pase?: string; relevo?: string; iceServers?: RTCIceServer[] | null }
/** Lo que llega por el tema. `q`: quién lo manda; lo pone el servidor, no el navegador. */
export type SenalDePantalla =
  | { t: "abierta"; c: string; s: string; q: string; p: string; d: number; r: string }
  | { t: "cerrada"; c: string; s: string; q: string }
  | { t: "para-ti"; c: string; s: string; q: string; de: string; a: string | null; dato: Dato };

export interface FuenteDeLaPantalla {
  pantalla: {
    manda(p: PedidoDePantalla): Promise<RespuestaDePantalla>;
    /** Mientras alguien escuche, el tema sigue abierto aunque se salga de la pantalla del chat. */
    escucha(alLlegar: (s: SenalDePantalla) => void): () => void;
  };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const esId = (x: unknown): x is string => typeof x === "string" && UUID.test(x);
const esHora = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x > 0;
const esPase = (x: unknown): x is string => typeof x === "string" && /^[\w.-]{20,900}$/.test(x);
const objeto = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);

export function leeDato(x: unknown): Dato | null {
  const d = objeto(x);
  if (!d) return null;
  if (d.k === "adios") return { k: "adios" };
  const i = d.i;
  if (typeof i !== "number" || !Number.isSafeInteger(i) || i < 0) return null;
  if (d.k === "quiero") return { k: "quiero", i, ...(d.relevo === 1 ? { relevo: 1 as const } : {}) };
  if (d.k === "lleno") return { k: "lleno", i };
  if ((d.k === "oferta" || d.k === "respuesta") && typeof d.sdp === "string" && d.sdp.startsWith("v=0") && d.sdp.length <= LARGO_MAXIMO_DE_SDP) return { k: d.k, i, sdp: d.sdp };
  return null;
}

/** Lo que llega a la ruta: solo sus campos, o null. */
export function leePedido(x: unknown): PedidoDePantalla | null {
  const p = objeto(x);
  if (!p || !esId(p.c)) return null;
  if (p.accion === "relevo" || p.accion === "cierra") return esPase(p.pase) ? { accion: p.accion, c: p.c, pase: p.pase } : null;
  if (p.accion === "latido") {
    if (!esId(p.p) || !(p.pase === undefined || esPase(p.pase))) return null;
    return { accion: "latido", c: p.c, p: p.p, ...(p.pase ? { pase: p.pase } : {}) };
  }
  if (!esId(p.s)) return null;
  const dato = leeDato(p.dato);
  if (p.accion !== "senal" || !dato || !esId(p.para) || !esId(p.de) || !(p.a === null || esId(p.a))) return null;
  return { accion: "senal", c: p.c, s: p.s, para: p.para, de: p.de, a: p.a, dato };
}

/** Lo que llega por el tema: entrada de fuera, solo con sus campos. */
export function leeSenalDePantalla(x: unknown): SenalDePantalla | null {
  const s = objeto(x);
  if (!s || !esId(s.c) || !esId(s.s) || !esId(s.q)) return null;
  const base = { c: s.c, s: s.s, q: s.q };
  if (s.t === "cerrada") return { t: "cerrada", ...base };
  if (s.t === "abierta") return esId(s.p) && esHora(s.d) && esPase(s.r) ? { t: "abierta", ...base, p: s.p, d: s.d, r: s.r } : null;
  const dato = leeDato(s.dato);
  if (s.t !== "para-ti" || !dato || !esId(s.de) || !(s.a === null || esId(s.a))) return null;
  return { t: "para-ti", ...base, de: s.de, a: s.a, dato };
}

/** Dos a la vez en la misma conversación: sigue quien empezó antes. */
export const empezoAntes = (a: { d: number; s: string }, b: { d: number; s: string }) => a.d < b.d || (a.d === b.d && a.s < b.s);

// ---- Este aparato ----
export type QuePuede = "nada" | "mirar" | "actualizar" | "compartir";
/**
 * Qué puede hacer este aparato. En un teléfono o tableta, nada. La app de Windows necesita la versión que trae su propio selector
 * de ventanas, que lo dice en su agente; con una anterior se puede mirar, y el botón explica que hay que actualizar.
 */
export function quePuedeEsteAparato(e: { agente: string; puntosDeToque: number; hayCaptura: boolean; hayWebRTC: boolean; enUnMarco: boolean; enEnsenanza: boolean }): QuePuede {
  if (!e.hayWebRTC || e.enUnMarco || e.enEnsenanza) return "nada";
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(e.agente) || (/Macintosh/.test(e.agente) && e.puntosDeToque > 1)) return "nada";
  if (/\b(RTGHub|RDZHub)\/\S/.test(e.agente)) return /\bIFloorPantalla\/\d/.test(e.agente) ? "compartir" : "actualizar";
  return e.hayCaptura ? "compartir" : "mirar";
}

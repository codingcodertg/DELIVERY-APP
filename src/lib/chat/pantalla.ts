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
/** Lo que dura un pase del relevo. */
export const RELEVO_SEG = 2 * 60 * 60;
/** Para que cada aparato sepa su dirección de salida. Público y gratis; no pasa vídeo por ahí. */
export const STUN: RTCIceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];

/** Lo que se dicen quien presenta y quien mira. `i`: el intento, para no mezclar una respuesta vieja con uno nuevo. */
export type Dato =
  | { k: "quiero"; i: number; relevo?: 1 }
  | { k: "oferta"; i: number; sdp: string }
  | { k: "respuesta"; i: number; sdp: string }
  | { k: "lleno"; i: number }
  | { k: "adios" };
/** `c` conversación, `s` esta vez que se comparte, `p` la página, `d` desde cuándo (ms). */
export type PedidoDePantalla =
  | { accion: "latido"; c: string; s: string; p: string; d: number }
  | { accion: "cierra"; c: string; s: string }
  | { accion: "senal"; c: string; s: string; para: string; de: string; a: string | null; dato: Dato }
  | { accion: "relevo"; c: string };
export interface RespuestaDePantalla { miembros?: string[]; iceServers?: RTCIceServer[] | null }
/** Lo que llega por el tema. `q`: quién lo manda; lo pone el servidor, no el navegador. */
export type SenalDePantalla =
  | { t: "abierta"; c: string; s: string; q: string; p: string; d: number }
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
  if (p.accion === "relevo") return { accion: "relevo", c: p.c };
  if (!esId(p.s)) return null;
  if (p.accion === "cierra") return { accion: "cierra", c: p.c, s: p.s };
  if (p.accion === "latido") return esId(p.p) && esHora(p.d) ? { accion: "latido", c: p.c, s: p.s, p: p.p, d: p.d } : null;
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
  if (s.t === "abierta") return esId(s.p) && esHora(s.d) ? { t: "abierta", ...base, p: s.p, d: s.d } : null;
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

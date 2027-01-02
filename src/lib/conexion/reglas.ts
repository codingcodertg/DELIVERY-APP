// ¿Es el internet, es nuestro servidor, falta un trozo de la app o es una falla de la app? (2027-01-01). PURO: sin window,
// sin red. Lo usan las pantallas de error, la capa que reintenta los trozos y la franja de «sin conexión».
//
// La pregunta del dueño: «decir no hay conexión, revisa y reintentar […] o si es otra cosa que diga». `navigator.onLine`
// no vale como respuesta (dice que sí con un Wi-Fi sin salida), así que se pregunta a dos proveedores que no dependen el
// uno del otro y a nuestro propio sitio.

import { esCorteDeRed } from "@/lib/fallas/red";

/** ok: contestó. fallo: el navegador no pudo. tiempo: no contestó a tiempo. raro: contestó otra cosa (un portal de Wi-Fi). */
export type ResultadoDeSonda = "ok" | "fallo" | "tiempo" | "raro";
export type QuienContesta = "sitio" | "cloudflare" | "google";
export interface Sonda { quien: QuienContesta; r: ResultadoDeSonda; ms: number; http?: number | null }
export interface Sondeo { sitio: Sonda; internet: Sonda[] }

/** Los dos proveedores: direcciones hechas para esto, que contestan 204 sin contenido. Están en el CSP (`next.config.mjs`). */
export const PROVEEDORES: readonly { quien: Exclude<QuienContesta, "sitio">; url: string }[] = [
  { quien: "cloudflare", url: "https://cp.cloudflare.com/generate_204" },
  { quien: "google", url: "https://www.gstatic.com/generate_204" },
];
export const TOPE_DE_SONDA_MS = 6_000;

export type Veredicto = "bien" | "servidor" | "sin_internet";

/**
 * Manda nuestro sitio: si contesta, hay internet digan lo que digan los otros (una empresa puede tenerlos bloqueados). Si
 * no contesta, basta con UN proveedor para saber que el internet está bien y que es cosa nuestra.
 */
export function veredicto(s: Sondeo): Veredicto {
  if (s.sitio.r === "ok") return "bien";
  return s.internet.some((p) => p.r === "ok") ? "servidor" : "sin_internet";
}

/** Nadie dijo que no: solo se acabó el tiempo. Es una red lenta, y se dice así. */
export function esLenta(s: Sondeo): boolean {
  return veredicto(s) === "sin_internet" && [s.sitio, ...s.internet].every((p) => p.r === "tiempo");
}

/** ¿Es la respuesta de /api/version? Un portal de Wi-Fi contesta 200 con su propia página. */
export function esNuestraVersion(cuerpo: unknown): boolean {
  const v = (cuerpo as { versions?: unknown } | null)?.versions;
  return !!v && typeof v === "object" && typeof (v as Record<string, unknown>).deliveries === "string";
}

/** Va en todas las respuestas del sitio (`next.config.mjs`), también en las de la tarjeta y la invitación, donde /api/version no existe. */
export const NUESTRA_CABECERA = "x-permitted-cross-domain-policies";

// ---- Qué clase de error es ---------------------------------------------------------------------------------------

/**
 * trozo: no bajó un fichero de la app. paquete: bajó, pero lo cargado no encaja (a medias o mezclado). red: el error ES
 * un corte que llegó a la pantalla. app: lo demás, una falla de verdad.
 */
export type ClaseDeError = "trozo" | "paquete" | "red" | "app";
type ErrorVisto = { name?: string; message?: string; stack?: string } | null | undefined;

const RE_TROZO = /chunkloaderror|loading (?:css )?chunk|css_chunk_load_failed|dynamically imported module|importing a module script failed/i;
/** webpack pide la fábrica de un módulo que no está: `undefined.call(…)`, en el texto de cada motor. */
const RE_FABRICA_AUSENTE = /reading 'call'|undefined is not an object \(evaluating '[^']*\.call|\bis undefined$|undefined \(reading "call"\)/i;
const RE_CORTE_A_MEDIAS = /^(?:network error|connection closed\.?|error in input stream|the network connection was lost\.?|BodyStreamBuffer was aborted)$/i;

/** La primera línea de la pila que es un marco. */
function primerMarco(pila: string): string {
  return pila.split("\n").map((l) => l.trim()).find((l) => /^at\s/.test(l) || /^[^\s@]*@/.test(l)) ?? "";
}

export function claseDeError(e: ErrorVisto): ClaseDeError {
  const texto = `${e?.name ?? ""} ${e?.message ?? ""}`;
  const mensaje = (e?.message ?? "").trim();
  if (RE_TROZO.test(texto)) return "trozo";
  // Solo si quien falló es el propio cargador de webpack: el mismo texto en código nuestro es una falla de verdad y se dice.
  if (RE_FABRICA_AUSENTE.test(mensaje) && /webpack-[\w.]+\.js|__webpack_require__/.test(primerMarco(e?.stack ?? ""))) return "paquete";
  if (esCorteDeRed(mensaje) || RE_CORTE_A_MEDIAS.test(mensaje)) return "red";
  return "app";
}

/** El fichero que no bajó, si el error lo dice (webpack lo pone en el mensaje y en `request`). Solo los nuestros. */
export function ficheroDelError(e: (ErrorVisto & { request?: unknown }) | null | undefined): string | null {
  const u = typeof e?.request === "string" ? e.request : /\(?(?:error|missing|timeout): ([^\s)]+)/.exec(e?.message ?? "")?.[1];
  return u && u.includes("/_next/static/") ? u : null;
}

// ---- Reintentar ---------------------------------------------------------------------------------------------------

const ESPERAS_S = [3, 5, 8, 13, 20, 30];
/** Segundos hasta el intento siguiente, después de `fallidos` seguidos. */
export function esperaTras(fallidos: number): number {
  return ESPERAS_S[Math.min(Math.max(fallidos, 1), ESPERAS_S.length) - 1];
}
/** Con nuestro servidor sin contestar tantas veces seguidas (más de un minuto), deja de ser un tropiezo y se guarda el diagnóstico. */
export const INTENTOS_ANTES_DE_AVISAR = 6;

// ---- El freno de las recargas: por falla, no uno para todas -------------------------------------------------------

export type RecargasHechas = Record<string, { n: number; en: number }>;
export const VENTANA_DE_RECARGAS_MS = 10 * 60_000;
/** Un trozo merece dos (el servidor pudo estar a medio publicar); lo demás, una. */
export const RECARGAS_POR_CLASE: Record<ClaseDeError, number> = { trozo: 2, paquete: 1, red: 1, app: 1 };
/** Y entre todas las fallas, esto: si cada recarga trae un error distinto, también es un bucle. */
export const RECARGAS_EN_TOTAL = 4;

export function leeRecargas(crudo: string | null, ahora: number): RecargasHechas {
  try {
    const v = JSON.parse(crudo ?? "{}") as RecargasHechas;
    return Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {})
      .filter(([, x]) => x && Number.isFinite(x.n) && Number.isFinite(x.en) && x.en <= ahora + 60_000 && ahora - x.en < VENTANA_DE_RECARGAS_MS));
  } catch { return {}; }
}
export function cabeOtraRecarga(hechas: RecargasHechas, huella: string, clase: ClaseDeError): boolean {
  const total = Object.values(hechas).reduce((n, x) => n + x.n, 0);
  return total < RECARGAS_EN_TOTAL && (hechas[huella]?.n ?? 0) < RECARGAS_POR_CLASE[clase];
}
export function anotaRecarga(hechas: RecargasHechas, huella: string, ahora: number): RecargasHechas {
  return { ...hechas, [huella]: { n: (hechas[huella]?.n ?? 0) + 1, en: ahora } };
}

// ---- Qué hace la pantalla con lo que se midió ---------------------------------------------------------------------

export type Paso = "espera" | "recarga" | "recarga_al_soltar" | "final";

/**
 * Nunca se recarga sin que nuestro sitio haya contestado. Una falla de la app no se arregla recargando, salvo que haya
 * ocurrido con la conexión caída: entonces lo más probable es que fuera por eso, y merece una.
 */
export function siguientePaso(a: { veredicto: Veredicto; clase: ClaseDeError; huboCorte: boolean; cabe: boolean; libre: boolean }): Paso {
  if (a.veredicto !== "bien") return "espera";
  if (a.clase === "app" && !a.huboCorte) return "final";
  if (!a.cabe) return "final";
  return a.libre ? "recarga" : "recarga_al_soltar";
}

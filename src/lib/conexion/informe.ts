// El diagnóstico que llega solo como solicitud de ayuda (2027-01-01). PURO: lo usan el navegador (arma) y la ruta
// /api/diagnostico (valida, limpia y escribe). Nunca por una simple falta de internet: eso no es una falla.
//
// Nadie lo escribió, y se nota: el remitente es la app, `user_id` va vacío, y el texto empieza diciéndolo. A quién le pasó
// va dentro, y lo pone el servidor con la sesión.
//
// Lo que NO lleva: nada escrito por la persona, query strings, números de orden o de ficha en la ruta, correos, tokens.

import { huellaDeFalla, limpiarRuta, limpiarTexto } from "@/lib/fallas/reglas";
import type { QuienContesta, ResultadoDeSonda, Sonda } from "./reglas";

export const TIPOS_DE_DIAGNOSTICO = ["app", "trozo", "servidor"] as const;
export type TipoDeDiagnostico = (typeof TIPOS_DE_DIAGNOSTICO)[number];

export interface Diagnostico {
  /** De quién era la sesión cuando pasó. El servidor lo compara con la suya: si ya entró otra persona, se tira. */
  usuario: string | null;
  tipo: TipoDeDiagnostico;
  ruta: string;
  version: string;
  componente: string;
  mensaje: string;
  pila: string;
  sondas: Sonda[];
  intentos: number;
  escritorio: boolean;
  /** Cuándo pasó, en ISO: puede enviarse más tarde. */
  cuando: string;
  dispositivo: unknown;
}

export const TOPES = {
  cuerpo: 12_000, mensaje: 400, pila: 1_500, componente: 80,
  /** Por persona y hora, contando los repetidos. */
  porPersonaYHora: 10,
  /** De la misma falla, entre todos, en un día: con tres personas ya se sabe que es general. */
  porFallaYDia: 3,
  /** Entre todo y todos, en un día. Un apagón no puede llenar la bandeja. */
  porDia: 25,
  /** Cuánto puede esperar en el equipo de la persona antes de no servir. */
  edadMs: 3 * 24 * 60 * 60_000,
} as const;

export const REMITENTE_AUTOMATICO = "iFloor (automatic report)";

/** La ruta sin lo que identifica una ficha: los ids y los números largos. */
export function rutaSinFichas(ruta: unknown): string {
  // Antes que `limpiarRuta`: ella tacha media ficha creyendo que es un teléfono, y lo que queda ya no se reconoce.
  const camino = typeof ruta === "string" ? ruta.slice(0, 500).split(/[?#]/)[0] : "";
  return limpiarRuta(camino.split("/").map((s) => (/\d{3,}|^[0-9a-f-]{16,}$/i.test(s) ? ":id" : s)).join("/"));
}

const QUIENES: readonly QuienContesta[] = ["sitio", "cloudflare", "google"];
const RESULTADOS: readonly ResultadoDeSonda[] = ["ok", "fallo", "tiempo", "raro"];
function limpiaSondas(v: unknown): Sonda[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 3).flatMap((x: Partial<Sonda> | null) => {
    const quien = QUIENES.find((q) => q === x?.quien), r = RESULTADOS.find((q) => q === x?.r);
    if (!quien || !r) return [];
    const ms = Number.isFinite(x!.ms) ? Math.min(Math.max(Math.round(x!.ms!), 0), 120_000) : 0;
    return [{ quien, r, ms, http: Number.isInteger(x!.http) && x!.http! >= 100 && x!.http! < 600 ? x!.http! : null }];
  });
}

export type DiagnosticoLimpio = Omit<Diagnostico, "dispositivo"> & { huella: string };

/** Lo que llega del navegador, comprobado y limpio. `null` si no sirve o es viejo. */
export function limpiaDiagnostico(crudo: unknown, ahora: number): DiagnosticoLimpio | null {
  if (!crudo || typeof crudo !== "object") return null;
  const d = crudo as Record<string, unknown>;
  const tipo = TIPOS_DE_DIAGNOSTICO.find((t) => t === d.tipo);
  const cuando = typeof d.cuando === "string" ? Date.parse(d.cuando) : NaN;
  if (!tipo || !Number.isFinite(cuando) || cuando > ahora + 10 * 60_000 || ahora - cuando > TOPES.edadMs) return null;
  const mensaje = limpiarTexto(d.mensaje, TOPES.mensaje).trim();
  if (!mensaje && tipo !== "servidor") return null;
  const ruta = rutaSinFichas(d.ruta);
  const pila = limpiarTexto(d.pila, TOPES.pila).trim();
  return {
    usuario: typeof d.usuario === "string" ? d.usuario.slice(0, 64) : null,
    tipo, ruta, mensaje, pila,
    version: typeof d.version === "string" && /^\d{1,4}(?:\.\d{1,5}){1,3}$/.test(d.version) ? d.version : "?",
    componente: limpiarTexto(d.componente, TOPES.componente).trim(),
    sondas: limpiaSondas(d.sondas),
    intentos: Number.isInteger(d.intentos) ? Math.min(Math.max(d.intentos as number, 0), 999) : 0,
    escritorio: d.escritorio === true,
    cuando: new Date(cuando).toISOString(),
    huella: huellaDelDiagnostico({ tipo, ruta, mensaje, pila }),
  };
}

/** La misma falla: un servidor que no contesta es una sola, venga de la pantalla que venga. */
export function huellaDelDiagnostico(d: { tipo: TipoDeDiagnostico; ruta: string; mensaje: string; pila: string }): string {
  if (d.tipo === "servidor") return huellaDeFalla({ origen: "servidor", ruta: "", mensaje: "no contesta" });
  return huellaDeFalla({ origen: d.tipo, ruta: d.tipo === "trozo" ? "" : d.ruta, mensaje: d.mensaje, pila: d.tipo === "trozo" ? "" : d.pila });
}

const QUE_ES: Record<TipoDeDiagnostico, string> = {
  app: "An error in the app. The internet and our server were answering.",
  trozo: "A piece of the app would not download, and reloading did not fix it. The internet and our server were answering.",
  servidor: "Our server did not answer for more than a minute. The internet was working.",
};
const NOMBRES: Record<QuienContesta, string> = { sitio: "Our server", cloudflare: "Internet (Cloudflare)", google: "Internet (Google)" };
const DICHO: Record<ResultadoDeSonda, string> = { ok: "answered", fallo: "no answer", tiempo: "timed out", raro: "answered something else" };

/** El mensaje de la solicitud. En inglés, como el resto de lo que llega a la bandeja, con la advertencia en los dos idiomas. */
export function textoDelDiagnostico(d: DiagnosticoLimpio, quien: { nombre: string; viendoComo?: string | null }): string {
  return [
    "AUTOMATIC REPORT. The app sent this by itself; nobody wrote it.",
    "REPORTE AUTOMÁTICO. Lo mandó la app sola; nadie lo escribió.",
    "",
    QUE_ES[d.tipo],
    "",
    `Happened to: ${limpiarTexto(quien.nombre, 120)}${quien.viendoComo ? ` (admin, viewing as ${limpiarTexto(quien.viendoComo, 120)})` : ""}`,
    `When: ${d.cuando}`,
    `Screen: ${d.ruta} · version ${d.version}${d.escritorio ? " · desktop app" : ""}`,
    ...d.sondas.map((s) => `${NOMBRES[s.quien]}: ${DICHO[s.r]}${s.http ? ` (HTTP ${s.http})` : ""} in ${s.ms} ms`),
    `Attempts: ${d.intentos}`,
    d.mensaje ? `\nError: ${d.mensaje}` : "",
    d.componente ? `Caught by: ${d.componente}` : "",
    d.pila ? `\n${d.pila}` : "",
    `\nFingerprint: ${d.huella}`,
  ].filter((l, i) => l !== "" || i < 6).join("\n").slice(0, 4_900);
}

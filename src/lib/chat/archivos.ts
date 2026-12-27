import { FOTOS_QUE_SE_CONVIERTEN, TAMANO_MAXIMO_DE_ARCHIVO, TIPOS_DE_ARCHIVO, TIPOS_QUE_SE_VEN } from "./contrato";

/**
 * Los archivos del chat: las reglas puras. Sin red, sin almacén y sin tocar la página. Deciden antes de subir, para no
 * gastar la subida de la persona; el almacén y la base repiten sus topes y son los que mandan.
 */

/** La extensión sale del TIPO, nunca del nombre que trae el archivo: «foto.html» con tipo image/png se guarda como png. */
const EXTENSION = new Map<string, string>(Object.entries({
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic", "image/heif": "heif",
  "application/pdf": "pdf", "text/plain": "txt", "text/csv": "csv",
  "application/msword": "doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt", "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "video/mp4": "mp4", "video/quicktime": "mov",
}));

/** El tipo sin sus parámetros («text/plain;charset=utf-8» es text/plain) y en minúsculas. */
export const tipoBase = (tipo: string): string => tipo.split(";")[0].trim().toLowerCase();

/** null: un tipo que no se admite. */
export const extensionDe = (tipo: string): string | null => EXTENSION.get(tipoBase(tipo)) ?? null;

export type MotivoDeRechazo = "tipo" | "tamano" | "vacio";
/** Por qué la revisión del servidor no dejó pasar unos bytes: no son lo que dicen, llevan metadatos, no llegaron o cambiaron. */
export type MotivoDeRevision = "tipo" | "metadatos" | "tamano" | "no-esta" | "cambio";

export const API_ARCHIVO = "/api/chat/archivo";
export const API_REVISAR_ARCHIVO = "/api/chat/archivo/revisar";

/** null: se puede subir. Si no, por qué no, para que la pantalla lo diga. */
export function porQueNoSeSube(a: { tipo: string; tamano: number }): MotivoDeRechazo | null {
  if (!TIPOS_DE_ARCHIVO.includes(tipoBase(a.tipo)) || !extensionDe(a.tipo)) return "tipo";
  if (!(a.tamano >= 1)) return "vacio";
  return a.tamano <= TAMANO_MAXIMO_DE_ARCHIVO ? null : "tamano";
}

/** Al ELEGIR un archivo: lo que se guarda, más las fotos que el navegador convierte antes de subir (HEIC). */
export function porQueNoSeElige(a: { tipo: string; tamano: number }, tope = TAMANO_MAXIMO_DE_ARCHIVO): MotivoDeRechazo | null {
  const tipo = tipoBase(a.tipo);
  if (!FOTOS_QUE_SE_CONVIERTEN.includes(tipo) && (!TIPOS_DE_ARCHIVO.includes(tipo) || !extensionDe(tipo))) return "tipo";
  if (!(a.tamano >= 1)) return "vacio";
  return a.tamano <= tope ? null : "tamano";
}

/** ¿Se pinta dentro del mensaje? El resto se descarga. */
export const seVeEnElMensaje = (tipo: string): boolean => TIPOS_QUE_SE_VEN.includes(tipoBase(tipo));

export const LADO_MAXIMO_DE_FOTO = 2000;
/** A qué tamaño queda una foto antes de subirla. Nunca se agranda. null: unas medidas que no sirven. */
export function planDeReduccion(ancho: number, alto: number, lado = LADO_MAXIMO_DE_FOTO): { ancho: number; alto: number; reduce: boolean } | null {
  if (!Number.isFinite(ancho) || !Number.isFinite(alto) || ancho < 1 || alto < 1) return null;
  const escala = Math.min(1, lado / Math.max(ancho, alto));
  const mide = (n: number) => Math.max(1, Math.round(n * escala));
  return { ancho: mide(ancho), alto: mide(alto), reduce: escala < 1 };
}

export const LARGO_DEL_NOMBRE_DE_ARCHIVO = 200;
/**
 * El nombre con el que se guarda y se descarga: sin carpetas, sin caracteres de control ni invisibles (los que cambian el
 * sentido de la escritura disfrazan la extensión) y sin los que un sistema no admite. Si es largo, conserva la extensión.
 */
export function nombreLimpio(nombre: string): string {
  const s = (nombre.split(/[\\/]/).pop() ?? "").replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, "").replace(/[<>:"|?*]/g, "_")
    .replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
  if (!s) return "archivo";
  const letras = [...s];
  if (letras.length <= LARGO_DEL_NOMBRE_DE_ARCHIVO) return s;
  const cola = [...(/\.[A-Za-z0-9]{1,8}$/.exec(s)?.[0] ?? "")];
  return letras.slice(0, LARGO_DEL_NOMBRE_DE_ARCHIVO - cola.length).join("") + cola.join("");
}

/** «820 B», «14 KB», «2.3 MB»: igual en los dos idiomas. */
export function tamanoEnPalabras(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return Math.round(bytes) + " B";
  const kb = Math.round(bytes / 1024);
  if (kb < 1024) return kb + " KB";
  return (bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "") + " MB";
}

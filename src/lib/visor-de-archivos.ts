// Visor de archivos dentro de la app (RR. HH., ficha del candidato → «Archivos»).
// Decide cómo se enseña un archivo según su nombre: PDF en un marco, imagen en <img>,
// y lo demás (docx, xlsx…) con un aviso y botón Descargar, porque el navegador no lo pinta.

/** Cuánto vive el enlace firmado de un CV o adjunto. Corto: quien lo reciba copiado lo abre sin sesión. */
export const SEGUNDOS_DEL_ENLACE = 180;
/** Con el visor abierto, el enlace de «Descargar» se vuelve a firmar antes de que venza. */
export const REFIRMA_CADA_MS = 120_000;

export type TipoDeVisor = "pdf" | "imagen" | "otro";

const IMAGENES = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"];

export function extensionDe(nombre: string | null | undefined): string {
  const m = /\.([a-z0-9]+)$/i.exec((nombre ?? "").trim());
  return m ? m[1].toLowerCase() : "";
}

export function tipoDeVisor(nombre: string | null | undefined): TipoDeVisor {
  const ext = extensionDe(nombre);
  if (ext === "pdf") return "pdf";
  if (IMAGENES.includes(ext)) return "imagen";
  return "otro";
}

/**
 * En el WebView de Android (APK Capacitor) un PDF dentro de <iframe> sale en blanco y no hay pdf.js
 * en el proyecto: ahí el PDF sigue abriéndose como antes (fuera del visor). Imágenes y demás sí usan el visor.
 */
export function pdfFueraDelVisor(nombre: string | null | undefined, nativo: boolean, ua: string): boolean {
  return nativo && /android/i.test(ua) && tipoDeVisor(nombre) === "pdf";
}

/** URL para el botón Descargar: a la URL firmada de Supabase se le pide la descarga con su nombre (?download=). */
export function urlDeDescarga(url: string, nombre: string): string {
  if (!/^https?:/i.test(url) || !/\/storage\/v1\/object\/sign\//.test(url)) return url;
  return url + (url.includes("?") ? "&" : "?") + "download=" + encodeURIComponent(nombre);
}

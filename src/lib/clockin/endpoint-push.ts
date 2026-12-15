/**
 * Auditoría 2026-12-14 (F-134d57352b, F-91bbeec8b0): el servidor hace un POST al `endpoint` de cada suscripción.
 * Sin lista, un empleado podía guardar como «suscripción» una URL interna y el servidor la llamaba (SSRF a ciegas).
 * Solo se aceptan https a los servicios de push de los navegadores (FCM/Chrome-Edge-Android, Mozilla, Apple, WNS).
 * Medido 2026-12-14: todas las suscripciones guardadas son de web.push.apple.com.
 */
const HOSTS_EXACTOS = new Set(["fcm.googleapis.com", "android.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"]);
const SUFIJOS = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

export function esEndpointDePush(endpoint: string | null | undefined): boolean {
  let u: URL;
  try { u = new URL(String(endpoint ?? "")); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const h = u.hostname.toLowerCase();
  return HOSTS_EXACTOS.has(h) || SUFIJOS.some((s) => h.endsWith(s) && h.length > s.length);
}

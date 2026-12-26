/**
 * Auditoría 2026-12-14 (F-134d57352b, F-91bbeec8b0): el servidor hace un POST al `endpoint` de cada suscripción.
 * Sin lista, un empleado podía guardar como «suscripción» una URL interna y el servidor la llamaba (SSRF a ciegas).
 * Solo se aceptan https a los servicios de push de los navegadores (FCM/Chrome-Edge-Android, Mozilla, Apple, WNS).
 * Medido 2026-12-14: todas las suscripciones guardadas son de web.push.apple.com.
 */
const HOSTS_EXACTOS = new Set(["fcm.googleapis.com", "android.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"]);
const SUFIJOS = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

/**
 * La dirección YA NORMALIZADA de un servicio de push, o null. Es lo único que se guarda y a lo que se manda: nunca el
 * texto que llegó. `web-push` lee la dirección con el `url.parse` viejo de Node, que no entiende lo mismo que `URL`:
 * con «https://169.254.169.254;.push.apple.com/» uno ve un host de Apple y el otro la IP interna (revisión de seguridad
 * 2026-12-26). Con un host de solo letras, números, puntos y guiones, sin usuario ni puerto, los dos ven lo mismo.
 */
export function endpointDePush(endpoint: unknown): string | null {
  if (typeof endpoint !== "string") return null;
  let u: URL;
  try { u = new URL(endpoint); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null; // el 443 ya sale vacío
  const h = u.hostname;
  if (!/^[a-z0-9.-]+$/.test(h)) return null;
  return HOSTS_EXACTOS.has(h) || SUFIJOS.some((s) => h.endsWith(s) && h.length > s.length) ? u.href : null;
}

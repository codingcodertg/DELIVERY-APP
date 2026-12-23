/**
 * A dónde volver después de entrar (D-193).
 *
 * El `?next=` lo escribe el middleware al mandar al login a quien no tiene sesión, y también
 * viaja en el enlace de restablecer contraseña (`/auth/callback?next=/reset-password`). Como
 * llega por URL, cualquiera puede escribir lo que quiera ahí: se acepta SOLO una ruta interna.
 * `//evil.com` cuenta como externa para el navegador aunque empiece por barra; `/login` sería
 * un bucle. Todo lo demás cae a `fallback`.
 *
 * Caracteres de control: el analizador de URL (WHATWG, el de `new URL()` en Node y en el
 * navegador) ELIMINA tabuladores y saltos de línea de cualquier posición antes de resolver, así
 * que `/\t/evil.com` pasaría las comprobaciones de arriba y acabaría en `//evil.com`, o sea,
 * fuera del sitio. El auditor lo reprodujo con `?next=/%09/evil.com` (D-193). Ningún carácter
 * de control tiene uso legítimo en un `next`: cualquiera lo tumba, no solo los tres conocidos.
 */
export function safeNext(next: string | null | undefined, fallback = "/home"): string {
  if (!next) return fallback;
  const n = next.trim();
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1F\x7F]/.test(n)) return fallback;
  if (!n.startsWith("/") || n.startsWith("//") || n.startsWith("/\\")) return fallback;
  if (n === "/login" || n.startsWith("/login/") || n.startsWith("/login?")) return fallback;
  return n;
}

/** Por donde pasa quien ENTRA: el middleware la cambia por la app que eligió, o por el menú del hub (`entrada-al-app.ts`). */
export const RUTA_DE_ENTRADA = "/entrar";

/**
 * A dónde ir justo al entrar (D-839). Como `safeNext`, pero sin un destino concreto se va a `/entrar`.
 *
 * «Sin destino concreto» son la raíz pelada `/` (lo que abren la app del teléfono y la PWA) y `/home` (lo que abre la de
 * escritorio): las dos las escribe el middleware en `?next=` al mandar al login, y no son una página que alguien pidiera.
 */
export function destinoAlEntrar(next: string | null | undefined): string {
  const d = safeNext(next, RUTA_DE_ENTRADA);
  // Solo la raíz pelada: `/?order=…` es un enlace a una orden concreta y se respeta.
  return d === "/" || d === "/home" ? RUTA_DE_ENTRADA : d;
}

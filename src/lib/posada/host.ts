/**
 * El dominio público de la invitación de la Posada 2026 de empleados (copia del patrón de tarjetas, D-1097:
 * `lib/tarjetas/host.ts`). Es el ÚNICO sitio donde vive el nombre; el middleware, la página y la lista lo leen de aquí.
 */
export const HOST_DE_POSADA = "posada.rdztilegroup.com";
export const ORIGEN_DE_POSADA = `https://${HOST_DE_POSADA}`;

/** La invitación en el dominio del hub (para probarla) y destino interno de `/` en el dominio de la posada. */
export const RUTA_DE_LA_POSADA = "/posada";
/** Lo que se sirve (con 404) para todo lo que el dominio de la posada no debe enseñar. */
export const RUTA_404_DE_POSADA = "/posada/no-encontrada";

/** ¿Es la petición del dominio de la posada? Sin puerto, en minúsculas, sin el punto final del FQDN. */
export function esHostDePosada(host: string | null | undefined): boolean {
  if (!host) return false;
  const limpio = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  return limpio === HOST_DE_POSADA;
}

export type RutaEnHostDePosada = { kind: "pasa" } | { kind: "reescribe"; to: string } | { kind: "no-encontrada" };

/**
 * Qué hace el middleware con una ruta del dominio de la posada. Solo se sirve:
 *   - `/` → la invitación (reescrita a `/posada`);
 *   - sus ficheros (`/_next/`, imágenes de `/posada/`) y su API (`/api/posada/`).
 * `/og.png` y los íconos no pasan por el middleware (es un .png): los reescribe `next.config.mjs`.
 * Todo lo demás —el login, el hub, la API del hub, `/posada` misma— va a la 404 de la posada.
 */
export function rutaEnHostDePosada(pathname: string): RutaEnHostDePosada {
  if (pathname === "/") return { kind: "reescribe", to: RUTA_DE_LA_POSADA };
  if (pathname.startsWith("/_next/")) return { kind: "pasa" };
  if (pathname.startsWith("/posada/") && /\.(png|jpg|jpeg|webp|svg|ico)$/.test(pathname)) return { kind: "pasa" };
  if (pathname.startsWith("/api/posada/")) return { kind: "pasa" };
  return { kind: "no-encontrada" };
}

/**
 * El dominio público del hub, para enlaces que salen (correos, SMS, /track, /unsubscribe, /api/cv, OAuth de Outlook).
 *
 * Los dominios se escriben en un solo sitio: `desktop/dominios.js` (también lo leen la app de escritorio y la de
 * Android). Prioridad:
 *   1. `NEXT_PUBLIC_SITE_URL` si está puesta en Vercel — así el cambio a iFloor se hace con una variable, sin código.
 *   2. En Vercel, `SITIO_ACTUAL` (rtg-hub.vercel.app). NO se usa `VERCEL_PROJECT_PRODUCTION_URL`: Vercel pone ahí el
 *      dominio propio MÁS CORTO del proyecto, así que con `businesscard.rdztilegroup.com` (o al agregar el iFloor) los
 *      enlaces cambiaban solos de dominio — y el de tarjetas da 404 a todo lo que no es una tarjeta.
 *   3. Fuera de Vercel (local), el origen de la propia petición.
 */
import dominios from "../../desktop/dominios.js";

export const SITIO_ACTUAL: string = dominios.SITIO_ACTUAL;
export const DOMINIO_NUEVO: string = dominios.DOMINIO_NUEVO;
export const ORIGENES_PROPIOS: readonly string[] = dominios.ORIGENES_PROPIOS;

const sinBarra = (s: string) => s.replace(/\/+$/, "");

export function sitioPublico(urlDeLaPeticion: string, env: Record<string, string | undefined> = process.env): string {
  const explicito = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicito) return sinBarra(/^https?:\/\//.test(explicito) ? explicito : `https://${explicito}`);
  if (env.VERCEL || env.VERCEL_ENV || env.VERCEL_PROJECT_PRODUCTION_URL) return SITIO_ACTUAL;
  return new URL(urlDeLaPeticion).origin;
}

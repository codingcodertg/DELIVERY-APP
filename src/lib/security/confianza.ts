import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * D-1271: el «dispositivo de confianza» para una cuenta. Al entrar bien, el servidor emite una ficha firmada (HMAC-SHA256
 * de dispositivo + cuenta, con un secreto del servidor) en la cookie `rtg_trust`. Durante una espera por cuenta/IP solo
 * una ficha válida para ESE dispositivo y ESA cuenta deja probar la contraseña: un id de dispositivo inventado no basta.
 * Caben varias cuentas por aparato (un PC de tienda); se guardan las últimas 8.
 */
export const COOKIE_CONFIANZA = "rtg_trust";
const MAX_FICHAS = 8;

export const firma = (secreto: string, dispositivo: string, cuenta: string) =>
  createHmac("sha256", secreto).update(`${dispositivo}\n${cuenta.toLowerCase()}`).digest("base64url");

/** Las fichas de la cookie (`firma~firma~…`). */
export function fichasDe(cookieHeader: string | null | undefined): string[] {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE_CONFIANZA}=([^;]+)`).exec(cookieHeader ?? "");
  return m ? decodeURIComponent(m[1]).split("~").filter((x) => /^[A-Za-z0-9_-]{20,64}$/.test(x)) : [];
}

export function esDeConfianza(secreto: string | undefined, dispositivo: string | null, cuenta: string, fichas: string[]): boolean {
  if (!secreto || !dispositivo || !cuenta) return false;
  const buena = Buffer.from(firma(secreto, dispositivo, cuenta));
  return fichas.some((f) => { const b = Buffer.from(f); return b.length === buena.length && timingSafeEqual(b, buena); });
}

/** El valor nuevo de la cookie tras entrar bien: la ficha de esta cuenta delante, sin repetir, hasta 8. */
export function conFicha(secreto: string, dispositivo: string, cuenta: string, fichas: string[]): string {
  const f = firma(secreto, dispositivo, cuenta);
  return [f, ...fichas.filter((x) => x !== f)].slice(0, MAX_FICHAS).join("~");
}

import { METODOS_DE_ENTRAR_COMO, esAdmin } from "./impersonation";

/**
 * ¿Quién está detrás de esta sesión? (ayuda 99f9d90f, D-NEXT)
 *
 * «If admin is using other users to make tests and sends help request, consider it as admin request not the users
 * request». «Cambiar usuario» (D-243) CAMBIA la sesión: dentro, `auth.uid()` es la otra persona y el admin solo queda en
 * la cookie de retorno, que no va firmada. Por eso la cookie no prueba nada sola. Lo que prueba quién es:
 *
 *  1. la sesión la abrió un enlace de un solo uso (`amr` del token, que firma Supabase), con su hora;
 *  2. hay una fila `impersonation_start` hacia ESA persona a esa misma hora en `security_events`. La escribe el servidor al
 *     entrar; con su sesión, alguien solo puede escribir filas con su propio id como autor (nunca el de un admin);
 *  3. el autor de esa fila es admin HOY;
 *  4. y la cookie de retorno, si está, dice lo mismo.
 *
 * Aquí va lo puro; la lectura vive en `admin-detras-servidor.ts`.
 */

/** Cuánto puede separarse la hora del token de la fila del registro. Medido en producción: 0,3-0,4 s. */
export const MARGEN_ANTES_MS = 60_000;
export const MARGEN_DESPUES_MS = 10_000;

export type FilaDeEntrada = { actor_id: string | null; created_at: string };

/** La hora (epoch ms) en que un enlace de un solo uso abrió la sesión, o `null` si se abrió de otra forma. */
export function horaDeEntrarComo(accessToken: string | null | undefined): number | null {
  const parte = (accessToken ?? "").split(".")[1];
  if (!parte) return null;
  try {
    const b64 = parte.replace(/-/g, "+").replace(/_/g, "/");
    const { amr } = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4))) as { amr?: unknown };
    if (!Array.isArray(amr)) return null;
    for (const e of amr as { method?: unknown; timestamp?: unknown }[]) {
      if (typeof e?.method === "string" && METODOS_DE_ENTRAR_COMO.includes(e.method) && typeof e.timestamp === "number") return e.timestamp * 1000;
    }
    return null;
  } catch {
    return null;
  }
}

/** De las entradas hacia esta persona, la que abrió esta sesión: la más cercana a la hora del token, dentro del margen. */
export function entradaDeLaSesion(horaMs: number, filas: readonly FilaDeEntrada[]): string | null {
  const cerca = filas
    .map((f) => ({ actor: f.actor_id, d: horaMs - Date.parse(f.created_at) }))
    .filter((f) => !!f.actor && f.d >= -MARGEN_DESPUES_MS && f.d <= MARGEN_ANTES_MS)
    .sort((a, b) => Math.abs(a.d) - Math.abs(b.d));
  return cerca[0]?.actor ?? null;
}

export type Detras =
  /** Una sesión normal: quien escribe es quien dice la sesión. */
  | { tipo: "normal" }
  /** Un admin comprobado dentro de «Cambiar usuario». */
  | { tipo: "admin"; adminId: string }
  /** Parece «Cambiar usuario» pero no se pudo comprobar quién es: no se guarda nada a nombre de nadie. */
  | { tipo: "dudoso" };

export function decideQuienEstaDetras(p: {
  /** De `horaDeEntrarComo`. */
  horaMs: number | null;
  /** El admin que dice la cookie de retorno para ESTA persona, o `null` sin cookie. */
  adminDeLaCookie: string | null;
  /** `null` = no se pudo leer el registro. */
  filas: readonly FilaDeEntrada[] | null;
  rolDe: (id: string) => string | null | undefined;
}): Detras {
  // Entró con su contraseña: es ella, diga lo que diga una cookie vieja (o inventada).
  if (p.horaMs === null) return { tipo: "normal" };
  if (!p.filas) return { tipo: "dudoso" };
  const actor = entradaDeLaSesion(p.horaMs, p.filas);
  // Un enlace de correo que abrió la propia persona («olvidé mi contraseña») no tiene fila ni cookie: es ella.
  if (!actor) return p.adminDeLaCookie ? { tipo: "dudoso" } : { tipo: "normal" };
  if (!esAdmin(p.rolDe(actor))) return { tipo: "dudoso" };
  if (p.adminDeLaCookie && p.adminDeLaCookie !== actor) return { tipo: "dudoso" };
  return { tipo: "admin", adminId: actor };
}

/** El texto que dice en quién estaba el admin. Si el navegador ya lo puso, no se repite; con tope, sin cortar el nombre. */
export function conViendoComo(ubicacion: string | null, nombre: string, lang: "en" | "es", tope: number): string {
  const marca = lang === "es" ? `Cambiar usuario: viendo como ${nombre}` : `Change user: viewing as ${nombre}`;
  const base = (ubicacion ?? "").trim();
  if (!base) return marca.slice(0, tope);
  if (base.includes(marca)) return base;
  const sitio = tope - marca.length - 3;
  return (sitio > 0 ? `${base.slice(0, sitio).trimEnd()} — ${marca}` : marca).slice(0, tope);
}

export const NO_SE_PUDO_COMPROBAR = {
  en: "You are using «Change user» and we couldn't confirm your admin account. Nothing was sent: go back to your account and send it from there.",
  es: "Estás en «Cambiar usuario» y no se pudo comprobar tu cuenta de admin. No se envió nada: vuelve a tu cuenta y mándalo desde ahí.",
} as const;

export const RESPONDE_DESDE_TU_CUENTA = {
  en: "You are viewing as someone else. Go back to your account to reply — nothing was sent.",
  es: "Estás viendo como otra persona. Vuelve a tu cuenta para responder — no se envió nada.",
} as const;

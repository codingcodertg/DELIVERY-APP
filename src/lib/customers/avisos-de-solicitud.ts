import { textoEnTuIdioma } from "@/lib/aviso-en-tu-idioma";
/**
 * Los avisos (la campana 🔔) de las solicitudes de cliente (D-867, migración 243).
 *
 * El dueño: «cuando se cree un customer, que le notifique al usuario que lo pidió […] y si es rechazado, enviado a
 * revisar o aceptado, que le mande la notificación a ese usuario».
 *
 * Los avisos los ESCRIBE la base, en la misma transacción que la decisión (el disparador de la 243 sobre
 * `erp.customer_requests`), en `public.notifications`, la tabla de la campana de Entregas. Esto es lo puro: los textos
 * (que el SQL repite igual, y la prueba lo vigila), el enlace de cada aviso y a dónde lleva un aviso cualquiera al
 * pulsarlo, para las dos campanas.
 *
 * Sin la 243 en la base: la tabla no tiene `link` ni `message_es`; la campana enseña los avisos de siempre y estos
 * simplemente no llegan.
 */

export const AVISO_CLIENTE_NUEVA = "cliente_solicitud_nueva";
export const AVISO_CLIENTE_APROBADA = "cliente_solicitud_aprobada";
export const AVISO_CLIENTE_RECHAZADA = "cliente_solicitud_rechazada";
export const AVISO_CLIENTE_REVISAR = "cliente_solicitud_revisar";

export const AVISOS_DE_CLIENTE = [AVISO_CLIENTE_NUEVA, AVISO_CLIENTE_APROBADA, AVISO_CLIENTE_RECHAZADA, AVISO_CLIENTE_REVISAR] as const;
export type AvisoDeCliente = (typeof AVISOS_DE_CLIENTE)[number];

export const esAvisoDeCliente = (kind: string): kind is AvisoDeCliente => (AVISOS_DE_CLIENTE as readonly string[]).includes(kind);

export interface DatosDelAviso {
  /** El nombre del cliente (`payload.account`, o el de la fila en una edición). */
  cuenta: string;
  /** 'alta' o 'edicion'. */
  clase: "alta" | "edicion";
  /** Las tiendas («PHR», «PHR, ROMA»). */
  tiendas?: string;
  /** Quien pidió (en la nueva). */
  quien?: string;
  /** La nota del rechazo o de «Revisar». */
  nota?: string | null;
}

const conNota = (base: string, nota: string | null | undefined) => {
  const n = (nota ?? "").trim();
  return n ? `${base}: ${n}` : base;
};

/** El texto en los dos idiomas. La 243 lo arma igual en SQL. */
export function textoDelAviso(kind: AvisoDeCliente, d: DatosDelAviso): { en: string; es: string } {
  const cuenta = d.cuenta.trim() || "?";
  switch (kind) {
    case AVISO_CLIENTE_NUEVA: {
      const tiendas = d.tiendas?.trim() ? ` (${d.tiendas.trim()})` : "";
      const quien = d.quien?.trim() || "?";
      return d.clase === "edicion"
        ? { en: `📝 New edit request: ${cuenta}${tiendas} from ${quien}`, es: `📝 Nueva solicitud de edición: ${cuenta}${tiendas} de ${quien}` }
        : { en: `📝 New customer request: ${cuenta}${tiendas} from ${quien}`, es: `📝 Solicitud de cliente nuevo: ${cuenta}${tiendas} de ${quien}` };
    }
    case AVISO_CLIENTE_APROBADA:
      return d.clase === "edicion"
        ? { en: `✅ Edit to ${cuenta} approved`, es: `✅ Edición de ${cuenta} aprobada` }
        : { en: `✅ Customer ${cuenta} approved`, es: `✅ Cliente ${cuenta} aprobado` };
    case AVISO_CLIENTE_RECHAZADA:
      return { en: conNota(`❌ Request for ${cuenta} rejected`, d.nota), es: conNota(`❌ Solicitud de ${cuenta} rechazada`, d.nota) };
    case AVISO_CLIENTE_REVISAR:
      return { en: conNota(`⚠️ Request for ${cuenta} needs a check`, d.nota), es: conNota(`⚠️ Solicitud de ${cuenta} por revisar`, d.nota) };
  }
}

/**
 * El enlace de un aviso: lo aprobado, a la ficha del cliente (el primero creado, o el editado); lo demás, a Clientes
 * con esa solicitud abierta. La 243 lo arma igual.
 */
export function enlaceDelAviso(kind: AvisoDeCliente, s: { id: number; customer_id?: number | null; created_ids?: readonly number[] | null }): string {
  if (kind === AVISO_CLIENTE_APROBADA) {
    const ficha = s.created_ids?.[0] ?? s.customer_id ?? null;
    if (ficha != null) return `/customers/${ficha}`;
  }
  return `/customers?solicitud=${s.id}`;
}

/** El id de `?solicitud=N`, o null. */
export function solicitudDelEnlace(valor: string | null | undefined): number | null {
  const n = Number((valor ?? "").trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** El texto que se pinta: el español si lo hay y se mira en español; si no, `message`. */
export function mensajeDelAviso(n: { message: string; message_es?: string | null }, lang: string): string {
  // El idioma de quien lee, también para los avisos guardados en un solo idioma (lib/aviso-en-tu-idioma.ts).
  return textoEnTuIdioma(n, lang);
}

/**
 * Solo enlaces internos de la app: nada de `//otro-sitio`, `/\\otro-sitio`, `javascript:` ni esquemas raros, y nada
 * que empiece con `/_capacitor` (la ruta interna del proxy de Capacitor en la APK: auditoría 2026-12-14, hallazgo 1).
 */
export function enlaceSeguro(link: string | null | undefined): string | null {
  const l = (link ?? "").trim();
  if (!l.startsWith("/") || l.startsWith("//")) return null;
  // Sin caracteres de control ni barras invertidas crudas (el navegador las trata como «/»).
  if (/[\x00-\x1f\x7f\\]/.test(l)) return null;
  // La ruta decodificada varias veces (doble codificación): sin «\», control, «//», segmentos . / .. ni _capacitor.
  let ruta = l.split(/[?#]/)[0];
  for (let i = 0; i < 4; i++) {
    let sig: string;
    try {
      sig = decodeURIComponent(ruta);
    } catch {
      return null;
    }
    const baja = sig.toLowerCase();
    if (/[\x00-\x1f\x7f\\]/.test(sig) || baja.includes("//") || baja.includes("_capacitor")) return null;
    if (sig.split("/").some((s) => s === "." || s === "..")) return null;
    if (sig === ruta) break;
    ruta = sig;
  }
  // Normalizada por el analizador de URL del navegador: mismo origen y, otra vez, nada de _capacitor.
  const BASE = "https://x.invalid";
  let u: URL;
  try {
    u = new URL(l, BASE);
  } catch {
    return null;
  }
  if (u.origin !== BASE) return null;
  let p: string;
  try {
    p = decodeURIComponent(u.pathname).toLowerCase();
  } catch {
    return null;
  }
  if (p.includes("_capacitor") || p.startsWith("//")) return null;
  return u.pathname + u.search + u.hash;
}

/**
 * El correo al admin de una solicitud de cliente. Antes el alta (y la edición) se avisaba con una solicitud de AYUDA
 * (`/api/help`): llegaba como «Help request from …», se guardaba en `help_requests` y salía en «Solicitudes de ayuda».
 * Ahora tiene su propio asunto y su ruta (`/api/customers/aviso-solicitud`), y no toca `help_requests`.
 */
export const TITULO_SOLICITUD_DE_CLIENTE = { en: "New customer request", es: "Solicitud de cliente nuevo" } as const;
export const TITULO_SOLICITUD_DE_EDICION = { en: "Customer edit request", es: "Solicitud de edición de cliente" } as const;

export const TITULO_SOLICITUD_DE_ASOCIACION = { en: "Customer association request", es: "Solicitud de asociación de cliente" } as const;

export function tituloDeLaSolicitud(clase: "alta" | "edicion" | "asociacion", lang: "en" | "es"): string {
  return (clase === "edicion" ? TITULO_SOLICITUD_DE_EDICION : clase === "asociacion" ? TITULO_SOLICITUD_DE_ASOCIACION : TITULO_SOLICITUD_DE_CLIENTE)[lang];
}

/** El asunto del correo: «New customer request: IDEA from Everto (Sales rep)». Nunca «Help request». */
export function asuntoDelCorreoDeSolicitud(clase: "alta" | "edicion" | "asociacion", d: { cuenta: string; quien?: string | null; rol?: string | null }): string {
  const cuenta = d.cuenta.trim() || "?";
  const quien = d.quien?.trim() || "?";
  const rol = d.rol?.trim() ? ` (${d.rol.trim()})` : "";
  return `${tituloDeLaSolicitud(clase, "en")}: ${cuenta} from ${quien}${rol}`;
}

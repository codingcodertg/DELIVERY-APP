import { appForPath } from "@/lib/app-for-path";
import { APP_VERSIONS, type AppKey } from "@/lib/app-versions";
import { webUpdateAvailable } from "@/lib/app-update";

// ============================================================
// «Actualizar» en una pestaña actualiza todas (2026-12-27).
//
// El dueño: «parece que las pestañas están independientes cuando debería ser una sola app; le di actualizar a una pero la
// otra aún sigue con lo de actualizar». Quien pulsa avisa por un BroadcastChannel; cada pestaña comprueba por su cuenta si
// está vieja y si se puede recargar. Solo se propaga el botón: la recarga automática sigue repartida (D-563), y quien
// recibe el aviso no lo repite. Aquí, lo que se prueba sin navegador; lo demás, en `ActualizaConLasDemas`.
// ============================================================

export const CANAL_DE_ACTUALIZAR = "rtg-actualizar";
/** Le pide a la barra de la versión que pregunte ya: con la pestaña oculta no pregunta sola. */
export const EVENTO_MIRA_LA_VERSION = "rtg:mira-la-version";

/** Entre el aviso y la recarga: cada pestaña, un momento distinto. */
export const ESPERA_MINIMA_MS = 500;
export const ESPERA_MAXIMA_MS = 6_000;
/** Con la persona delante, lo que tiene que llevar sin tocar nada desde que terminó lo que tenía a medias. */
export const CALMA_MS = 10_000;

/** Esta página. El aviso también le llega a ella, por su propio oyente, y ya se está recargando. */
const YO = Math.random().toString(36).slice(2);
export const esDeOtraPestana = (mensaje: unknown): boolean => mensaje !== YO;

export function avisaALasDemas(): void {
  try {
    const canal = new BroadcastChannel(CANAL_DE_ACTUALIZAR);
    canal.postMessage(YO);
    canal.close();
  } catch { /* sin BroadcastChannel, cada pestaña por su cuenta */ }
}

/** Un número entre las dos esperas. */
export const esperaDeEstaPestana = (azar: number = Math.random()): number =>
  Math.round(ESPERA_MINIMA_MS + Math.min(Math.max(azar, 0), 1) * (ESPERA_MAXIMA_MS - ESPERA_MINIMA_MS));

/**
 * ¿Es vieja esta página? Recruiting y Time Tracker miran lo mismo que su barra, para no recargar un cronómetro por un cambio
 * de otra app. Las demás, lo suyo y lo común del hub (el chat, la burbuja), que va con la versión de Entregas.
 * `marca` es hacia qué versión se recarga: con la misma marca no se recarga dos veces. En las que tienen barra es la de su barra.
 */
export function queVersionToca(ruta: string, servidas: Partial<Record<AppKey, string>> | null | undefined, corriendo: Record<AppKey, string> = APP_VERSIONS): { vieja: boolean; marca: string } {
  const app = appForPath(ruta);
  const claves: AppKey[] = app === "timetracker" || app === "clockin" ? ["timetracker"]
    : app === "recruiting" || app === "deliveries" ? [app] : ["deliveries", app];
  return {
    vieja: claves.some((k) => webUpdateAvailable(corriendo[k], servidas?.[k])),
    marca: claves.map((k) => servidas?.[k] ?? "").join("+"),
  };
}

export interface Momento {
  /** La persona está en esta pestaña, o volvió a ella después del aviso. */
  delante: boolean;
  /** Hay algo a medias. */
  ocupada: boolean;
  /** Desde el aviso, alguna vez hubo algo a medias. */
  estuvoOcupada: boolean;
  /** Desde la última tecla o toque. */
  quietaMs: number;
}

/**
 * ¿Se recarga ahora? Nunca con algo a medias ni por volver a la pestaña (el dueño, 21 dic): con la persona delante solo si
 * lo que la frenaba era algo a medias y ya terminó. Si no, se queda la barra y se recarga cuando deje la pestaña.
 */
export function tocaRecargar(m: Momento): boolean {
  if (m.ocupada) return false;
  return !m.delante || (m.estuvoOcupada && m.quietaMs >= CALMA_MS);
}

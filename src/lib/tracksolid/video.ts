import { ErrorDeTracksolid, llamaTracksolid, type ConfigDeTracksolid, type FetchFn } from "./api";
import { tokenDeTracksolid, type AlmacenDeToken } from "./token";
import { puedeVerCamaras, puedeVerCamiones } from "./camiones";
import type { UserRole } from "@/lib/types";

// ============================================================
// Las cámaras en vivo de las dashcams JC261 (camino y cabina). Solo servidor.
//
// `jimi.device.live.page.url` devuelve la URL de la página H5 de TrackSolid que reproduce el video en vivo
// (probado con la cuenta real el 2026-12-14: code 0, `UrlCamera` en us.tracksolidpro.com, sin X-Frame-Options).
// La página trae su propio cambio de cámara; el método no recibe canal.
//
// Jimi castiga las llamadas seguidas (1005/1006), así que:
//   · la URL se guarda en memoria mientras vale (`VIGENCIA_DE_URL_MS`) y se reparte a quien la pida;
//   · sin URL guardada, a TrackSolid se le pregunta como mucho una vez por minuto por usuario y camión, y una
//     vez por minuto por camión en total;
//   · el token es SIEMPRE el de `tokenDeTracksolid` (nunca se pide uno por fuera).
// La cámara de cabina graba al chofer: solo admin y manager (`puedeVerCamaras`). Se pide sin audio.
// ============================================================

export { puedeVerCamaras };

/** La ruta exige las dos cosas: ver camiones (Entregas + `route_plan`, como sus hermanas) Y ser admin o manager. */
export function puedePedirCamaras(yo: { role: string | null; permissions: string[] | null; module_access: string[] | null } | null | undefined): boolean {
  if (!yo || !puedeVerCamaras(yo.role)) return false;
  return puedeVerCamiones({ role: yo.role as UserRole, permissions: yo.permissions, module_access: yo.module_access });
}

/** Cuánto se reutiliza una URL de reproducción antes de pedir otra. */
// 2026-12-14: una URL de 20 min ya abría una página en blanco; una de ~10 min a veces ya no arrancaba. Se reparte 3 min.
export const VIGENCIA_DE_URL_MS = 3 * 60_000;
/** Entre dos peticiones a TrackSolid por el mismo camión (y por el mismo usuario y camión). */
export const ESPERA_ENTRE_PETICIONES_MS = 60_000;

export type MemoriaDeVideo = { urls: Map<string, { url: string; hasta: number }>; peticiones: Map<string, number> };
const memoriaDeLaInstancia: MemoriaDeVideo = { urls: new Map(), peticiones: new Map() };

export type DepsDeVideo = {
  config: ConfigDeTracksolid;
  almacen: AlmacenDeToken;
  fetch: FetchFn;
  ahora?: () => number;
  espera?: (ms: number) => Promise<void>;
  memoria?: MemoriaDeVideo;
};

export type ResultadoDeVideo =
  | { estado: "ok"; url: string; guardada: boolean }
  | { estado: "espera"; segundos: number }
  | { estado: "error"; codigo: number; mensaje: string };

/** Solo se aceptan páginas de TrackSolid por https: lo que la tarjeta abre no puede ser cualquier cosa. */
export function urlDeReproduccionValida(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "tracksolidpro.com" || u.hostname.endsWith(".tracksolidpro.com"));
  } catch { return false; }
}

export async function urlDeVideoEnVivo(deps: DepsDeVideo, imei: string, usuario: string): Promise<ResultadoDeVideo> {
  const ahora = deps.ahora ?? Date.now;
  const m = deps.memoria ?? memoriaDeLaInstancia;
  const guardada = m.urls.get(imei);
  if (guardada && guardada.hasta > ahora()) return { estado: "ok", url: guardada.url, guardada: true };

  const claves = [`camion:${imei}`, `usuario:${usuario}:${imei}`];
  const ultima = Math.max(0, ...claves.map((k) => m.peticiones.get(k) ?? 0));
  if (ultima && ahora() - ultima < ESPERA_ENTRE_PETICIONES_MS) {
    return { estado: "espera", segundos: Math.ceil((ESPERA_ENTRE_PETICIONES_MS - (ahora() - ultima)) / 1000) };
  }
  for (const k of claves) m.peticiones.set(k, ahora());

  const pide = (token: string) => llamaTracksolid<{ UrlCamera?: unknown }>(deps.config, {
    method: "jimi.device.live.page.url", access_token: token, imei, type: "1", voice: "0",
  }, { fetch: deps.fetch, ahora: () => new Date(ahora()) });

  try {
    let token = await tokenDeTracksolid(deps);
    if (!token) return { estado: "espera", segundos: 60 };
    let r: { UrlCamera?: unknown } | null;
    try {
      r = await pide(token);
    } catch (e) {
      if (!(e instanceof ErrorDeTracksolid && e.esTokenInvalido)) throw e;
      await deps.almacen.guardaToken(null);
      token = await tokenDeTracksolid(deps);
      if (!token) return { estado: "espera", segundos: 60 };
      r = await pide(token);
    }
    const url = r?.UrlCamera;
    if (!urlDeReproduccionValida(url)) return { estado: "error", codigo: -3, mensaje: "no player URL in response" };
    m.urls.set(imei, { url, hasta: ahora() + VIGENCIA_DE_URL_MS });
    return { estado: "ok", url, guardada: false };
  } catch (e) {
    if (e instanceof ErrorDeTracksolid) {
      if (e.esDeFrecuencia) return { estado: "espera", segundos: 60 };
      return { estado: "error", codigo: e.codigo, mensaje: e.message.replace(/^TrackSolid -?\d+: /, "") };
    }
    return { estado: "error", codigo: -1, mensaje: "unexpected error" };
  }
}

import { installedApkVersion, installedFromPlay } from "@/lib/app-update";
import type { OutboxItem } from "@/lib/outbox";
import type { ShiftOp } from "@/lib/shift-outbox";

// ============================================================
// Actualización obligatoria de la app Android de Google Play: la decisión. PURO: sin React, sin red, sin window.
//
// El dueño: «mejor que me tire en el mismo app hey hay un update y que me obligue a update».
//
// Quién sabe qué:
//  · 18 en adelante, de Play: la app le pregunta a Play. Si Play no ofrece nada, no se exige, diga lo que diga el servidor.
//  · 17 de Play (« RDZPlay» en el user agent): no sabe preguntar. Manda la mínima del servidor (app-versions.ts), y como
//    Play puede no ofrecerla todavía, la pantalla da una salida tras dos intentos.
//  · 16: no dice de dónde se instaló. No se puede distinguir de una puesta a mano, que Play no podría actualizar (otra
//    firma): solo un aviso, nunca un bloqueo.
//  · Lo demás (navegador, escritorio, APK a mano): nada.
//
// Ante la duda no se bloquea: sin red, si la consulta falla, o si no se sabe si hay trabajo en curso.
//
// Quien no tiene turno, ni orden cargada, ni nada sin guardar va directo a la pantalla de actualizar. A los demás les sale
// una franja con su botón: también pueden actualizar en ese momento.
// ============================================================

/** La primera versión que trae PlayUpdatePlugin. */
export const PRIMERA_CON_PLAY = 18;
/** Se compiló para Play pero sin la marca « RDZPlay». */
export const VERSION_SIN_MARCA = 16;
export const URL_DE_PLAY = "https://play.google.com/store/apps/details?id=net.rdztilegroup.deliveries";
/** «Seguir por ahora» dura esto. */
export const APLAZO_MS = 4 * 60 * 60_000;
/** Intentos sin éxito antes de ofrecer «Seguir por ahora». Cancelar en la pantalla de Play no cuenta. */
export const INTENTOS_PARA_SALIR = 2;

export type EstadoDePlay = "disponible" | "en_progreso" | "ninguna" | "error" | "no_es_play";
/** `sin_guardar` y `subiendo` son lo único que se perdería al actualizar; un turno o una orden cargada están en la base. */
export type Trabajo = "libre" | "ruta" | "sin_guardar" | "subiendo" | "desconocido";
export type Via = "nativa" | "tienda" | "solo_aviso";

export interface EntradaDeExigencia {
  userAgent: string | null | undefined;
  conRed: boolean;
  /** Lo que contestó /api/version; null si falló o el servidor no lo manda. */
  servidor: { minima: number; exigir: boolean } | null | undefined;
  /** Lo que contestó el plugin; null si no lo hay o no contestó a tiempo. */
  play: EstadoDePlay | null;
}

/** ¿Merece la pena preguntar siquiera? Solo dentro de una app Android que pudo venir de Play. */
export function puedeVenirDePlay(userAgent: string | null | undefined): boolean {
  const version = installedApkVersion(userAgent);
  if (version == null) return false;
  // De la 18 en adelante lo dice el plugin (una puesta a mano contesta «no_es_play»), no la marca.
  return version >= PRIMERA_CON_PLAY || version === VERSION_SIN_MARCA || installedFromPlay(userAgent);
}

/** ¿Hay una actualización que pedir, y por dónde? null = nada que pedir. */
export function viaDeActualizacion(e: EntradaDeExigencia): Via | null {
  const version = installedApkVersion(e.userAgent);
  if (version == null || !puedeVenirDePlay(e.userAgent)) return null;
  if (!e.conRed || !e.servidor || e.servidor.exigir !== true) return null;
  if (version >= PRIMERA_CON_PLAY) {
    return e.play === "disponible" || e.play === "en_progreso" ? "nativa" : null;
  }
  const { minima } = e.servidor;
  if (!Number.isFinite(minima) || version >= minima) return null;
  return installedFromPlay(e.userAgent) ? "tienda" : "solo_aviso";
}

export type Decision =
  | { tipo: "nada" }
  | { tipo: "aviso"; via: Via; porque: Exclude<Trabajo, "libre"> | "aplazada" | "sin_marca" }
  | { tipo: "bloquea"; via: "nativa" | "tienda" };

/** `trabajo` null = todavía no se ha mirado: no se enseña nada. */
export function decide(via: Via | null, trabajo: Trabajo | null, aplazada: boolean): Decision {
  if (!via) return { tipo: "nada" };
  if (via === "solo_aviso") return { tipo: "aviso", via, porque: "sin_marca" };
  if (trabajo == null) return { tipo: "nada" };
  if (trabajo !== "libre") return { tipo: "aviso", via, porque: trabajo };
  if (aplazada) return { tipo: "aviso", via, porque: "aplazada" };
  return { tipo: "bloquea", via };
}

// ---- Trabajo en curso --------------------------------------------------------

/** Un turno abierto hace más de esto es un turno que se olvidó cerrar. Con algo cargado sigue contando como trabajo. */
export const TURNO_OLVIDADO_MS = 16 * 60 * 60_000;

export interface SenalesDeTrabajo {
  /** Algo escrito, firmado o elegido en la pantalla que nadie ha guardado. Un campo vacío o una ventana abierta no cuentan. */
  sinGuardar: boolean;
  /** Escrituras o subidas que siguen sin respuesta después de esperarlas un poco (fotos, firmas, formularios). */
  escriturasEnVuelo: number;
  /** Las colas del teléfono dicen que está en ruta, y la base aún no lo sabe (`rutaEnLaCola`). */
  rutaEnCola: boolean;
  /** Android está subiendo posiciones ahora mismo. */
  gpsActivo: boolean;
  /** Lo que dice la base; null si no se pudo leer. */
  base: { conSesion: boolean; turnoDesde: string | null; cargadas: number } | null;
  ahora: number;
}

const esReciente = (iso: string, ahora: number): boolean => {
  const t = Date.parse(iso);
  return Number.isNaN(t) || ahora - t < TURNO_OLVIDADO_MS;
};

/**
 * Tener algo en cola no es trabajo: las colas están guardadas en el teléfono y salen solas al volver a abrir. Pero una
 * entrada o una recogida marcadas sin señal ponen al chofer en ruta antes de que la base lo sepa.
 */
export function rutaEnLaCola(turnos: Pick<ShiftOp, "kind" | "at">[], hitos: Pick<OutboxItem, "deliveryId" | "stage" | "at">[], ahora: number): boolean {
  const porHora = <T extends { at: string }>(xs: T[]) => [...xs].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const ultimo = porHora(turnos).at(-1);
  if (ultimo?.kind === "in" && esReciente(ultimo.at, ahora)) return true;
  const porOrden = new Map(porHora(hitos).map((h) => [h.deliveryId, h] as const));
  return [...porOrden.values()].some((h) => h.stage === "picked_up" && esReciente(h.at, ahora));
}

export function trabajoEnCurso(s: SenalesDeTrabajo): Trabajo {
  if (s.sinGuardar) return "sin_guardar";
  if (s.escriturasEnVuelo > 0) return "subiendo";
  if (s.rutaEnCola) return "ruta";
  if (!s.base) return "desconocido";
  // Sesión caducada a media ruta: no se puede leer el turno, pero el GPS del turno sigue en marcha.
  if (!s.base.conSesion) return s.gpsActivo ? "ruta" : "libre";
  if (s.base.cargadas > 0) return "ruta";
  return s.base.turnoDesde && esReciente(s.base.turnoDesde, s.ahora) ? "ruta" : "libre";
}

// ---- La salida -----------------------------------------------------------------

/** Intentos sin éxito y aplazamiento, guardados en el teléfono. `para` = la versión que se pide: otra empieza de cero. */
export interface Salida { para: number; intentos: number; hasta: number }
export const CLAVE_DE_SALIDA = "rtg_play_salida_v1";

export function leeSalida(crudo: string | null, para: number): Salida {
  const nueva: Salida = { para, intentos: 0, hasta: 0 };
  if (!crudo) return nueva;
  try {
    const s = JSON.parse(crudo) as Partial<Salida> | null;
    if (!s || s.para !== para || typeof s.intentos !== "number" || typeof s.hasta !== "number") return nueva;
    return { para, intentos: s.intentos, hasta: s.hasta };
  } catch { return nueva; }
}

/** Un reloj cambiado no puede aplazar para siempre: más de APLAZO_MS por delante no vale. */
export function estaAplazada(s: Salida, ahora: number): boolean {
  return s.hasta > ahora && s.hasta - ahora <= APLAZO_MS;
}

export function puedeSalir(s: Salida): boolean {
  return s.intentos >= INTENTOS_PARA_SALIR;
}

/** Al aplazar, los intentos vuelven a cero: la próxima vez se pide de nuevo entero. */
export function aplaza(s: Salida, ahora: number): Salida {
  return { ...s, intentos: 0, hasta: ahora + APLAZO_MS };
}

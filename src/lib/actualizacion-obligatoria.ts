import { installedApkVersion, installedFromPlay } from "@/lib/app-update";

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
export type Trabajo = "libre" | "trabajando" | "desconocido";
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
  | { tipo: "aviso"; via: Via; porque: "trabajo" | "aplazada" | "sin_marca" }
  | { tipo: "bloquea"; via: "nativa" | "tienda" };

/** `trabajo` null = todavía no se ha mirado: no se enseña nada. */
export function decide(via: Via | null, trabajo: Trabajo | null, aplazada: boolean): Decision {
  if (!via) return { tipo: "nada" };
  if (via === "solo_aviso") return { tipo: "aviso", via, porque: "sin_marca" };
  if (trabajo == null) return { tipo: "nada" };
  if (trabajo !== "libre") return { tipo: "aviso", via, porque: "trabajo" };
  if (aplazada) return { tipo: "aviso", via, porque: "aplazada" };
  return { tipo: "bloquea", via };
}

// ---- Trabajo en curso --------------------------------------------------------

/** Un turno abierto hace más de esto es un turno que se olvidó cerrar. Con algo cargado sigue contando como trabajo. */
export const TURNO_OLVIDADO_MS = 16 * 60 * 60_000;
/** Lo que está en una cola guardada en el teléfono sobrevive a la actualización: se le da este rato para salir. */
export const ESPERA_DE_COLAS_MS = 10 * 60_000;

export interface SenalesDeTrabajo {
  /** Una ventana abierta, un campo con el foco o algo escrito sin guardar en la pantalla. */
  sinGuardar: boolean;
  /** Escrituras o subidas que han salido y aún no tienen respuesta (fotos, firmas, formularios). */
  escriturasEnVuelo: number;
  /** Puntos de GPS, hitos y fichajes en las colas del teléfono, y desde cuándo se ven pendientes. */
  enCola: number;
  enColaDesde: number | null;
  /** Android está subiendo posiciones ahora mismo. */
  gpsActivo: boolean;
  /** Lo que dice la base; null si no se pudo leer. */
  base: { conSesion: boolean; turnoDesde: string | null; cargadas: number } | null;
  ahora: number;
}

/** Lo que se sabe sin preguntar a la base. true = ya está claro que hay trabajo. */
export function trabajoEnElTelefono(s: Omit<SenalesDeTrabajo, "base" | "gpsActivo">): boolean {
  if (s.sinGuardar || s.escriturasEnVuelo > 0) return true;
  return s.enCola > 0 && s.ahora - (s.enColaDesde ?? s.ahora) < ESPERA_DE_COLAS_MS;
}

export function trabajoEnCurso(s: SenalesDeTrabajo): Trabajo {
  if (trabajoEnElTelefono(s)) return "trabajando";
  if (!s.base) return "desconocido";
  // Sesión caducada a media ruta: no se puede leer el turno, pero el GPS del turno sigue en marcha.
  if (!s.base.conSesion) return s.gpsActivo ? "trabajando" : "libre";
  if (s.base.cargadas > 0) return "trabajando";
  if (!s.base.turnoDesde) return "libre";
  const desde = Date.parse(s.base.turnoDesde);
  return Number.isNaN(desde) || s.ahora - desde < TURNO_OLVIDADO_MS ? "trabajando" : "libre";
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

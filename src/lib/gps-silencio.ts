import { installedApkVersion } from "@/lib/app-update";
import { BATERIA_AGOTADA_PCT, esTurnoDeNavegador } from "@/lib/gps-del-turno";
import { STALE_AFTER_MIN } from "@/lib/tracking-health";
import { turnoAutomaticoVencido } from "@/lib/turno-automatico";
import { isoInTZ } from "@/lib/utils";

// ============================================================
// Por qué está callado el teléfono de un chofer, AHORA.
//
// El aviso del Gestor (`trackingGaps`) solo mira turnos ABIERTOS. Quien trabaja desde un iPhone o un navegador no abre
// turno (D-831: solo la app Android), así que puede llevar semanas sin un solo punto y no aparecer en ningún sitio. Esto
// mira las dos cosas —el turno y lo que el chofer está marcando— y dice el motivo más probable con lo que ya se guarda.
//
// Los motivos son de dos clases y el texto lo respeta: lo que el teléfono DIJO (permiso, ubicación apagada, navegador,
// versión) se afirma; lo que se deduce (batería, sin internet) se dice como probable.
//
// Puro: sin React, sin red, sin reloj propio.
// ============================================================

export type MotivoDeSilencio =
  | "sin_turno"        // hoy recogió o entregó, y no hubo ni un turno: navegador o iPhone
  | "turno_olvidado"   // turno automático de otro día, sin carga vigente: no hay nada que rastrear
  | "navegador" | "sin_permiso" | "ubicacion_apagada"
  | "bateria" | "apk_vieja" | "sin_red_o_cerrada";

export interface SilencioDeGps {
  motivo: MotivoDeSilencio;
  /** Minutos desde el último punto de este turno; null si no hay ninguno (o no hay turno). */
  minutos: number | null;
  /** Rojo-ámbar si hay algo que arreglar; un turno olvidado es solo una nota. */
  hayQueHacer: boolean;
  en: string;
  es: string;
}

/** La primera APK que sube las posiciones sola con el teléfono bloqueado (D-838). Por debajo, solo al abrir la app. */
export const PRIMERA_APK_QUE_SUBE_SOLA = 7;

export interface DatosDelSilencio {
  ahora: number;
  /** Los turnos de ESTE chofer (abiertos y cerrados). */
  turnos: readonly { started_at: string; ended_at: string | null; note?: string | null; app?: string | null; gps?: string | null }[];
  /** Su último punto, si se conoce. */
  ultimo: { recorded_at: string; battery_pct?: number | null } | null;
  /** Cuándo marcó ÉL «recogido» o «entregado» (ms). Las marcas de la oficina no dicen nada de su teléfono. */
  marcas: readonly number[];
  /** Órdenes cargadas que cuentan hoy (`ordenesCargadasDe` con `hoy`). */
  cargasVigentes: number;
}

const dia = (ms: number) => isoInTZ(new Date(ms));

/** null = no hay nada que decir: reporta, acaba de empezar, o no está trabajando. */
export function silencioDelGps(x: DatosDelSilencio): SilencioDeGps | null {
  const hoy = dia(x.ahora);
  const deHoy = x.marcas.filter((m) => m <= x.ahora && dia(m) === hoy);
  const sinCerrar = x.turnos.find((s) => !s.ended_at) ?? null;
  const olvidado = !!sinCerrar && turnoAutomaticoVencido({ note: sinCerrar.note, diaDeInicio: dia(Date.parse(sinCerrar.started_at)), hoy, cargasVigentes: x.cargasVigentes });
  // Un turno olvidado de otro día no cuenta como turno de hoy si el chofer está marcando órdenes desde otro aparato.
  const abierto = olvidado && deHoy.length ? null : sinCerrar;

  if (!abierto) {
    // Con algún turno hoy, el silencio es el de siempre: entre viaje y viaje, o ya terminó.
    if (x.turnos.some((s) => dia(Date.parse(s.started_at)) === hoy || (s.ended_at != null && dia(Date.parse(s.ended_at)) === hoy))) return null;
    if (!deHoy.length || x.ahora - Math.min(...deHoy) < STALE_AFTER_MIN * 60_000) return null;
    return {
      motivo: "sin_turno", minutos: null, hayQueHacer: true,
      en: `No GPS today: ${deHoy.length} order mark(s) and no shift. Orders are probably being marked from an iPhone or a browser; only the Android app shares the location.`,
      es: `Sin GPS hoy: ${deHoy.length} marca(s) en órdenes y ningún turno. Seguramente marca desde un iPhone o un navegador; solo la app de Android comparte la ubicación.`,
    };
  }

  const inicio = Date.parse(abierto.started_at);
  const punto = x.ultimo ? Date.parse(x.ultimo.recorded_at) : NaN;
  const conPunto = Number.isFinite(punto) && punto >= inicio;
  const callado = Math.floor((x.ahora - (conPunto ? punto : inicio)) / 60_000);
  if (callado < STALE_AFTER_MIN) return null;
  const minutos = conPunto ? callado : null;
  const di = (motivo: MotivoDeSilencio, en: string, es: string, hayQueHacer = true): SilencioDeGps => ({ motivo, minutos, hayQueHacer, en, es });

  if (olvidado) {
    return di("turno_olvidado", `Shift left open since ${dia(inicio)}, nothing loaded today. It closes when the driver opens the app.`,
      `Turno abierto desde el ${dia(inicio)}, sin nada cargado hoy. Se cierra cuando el chofer abra la app.`, false);
  }
  if (esTurnoDeNavegador(abierto.app)) return di("navegador", "Clocked in from a browser: it does not share the location. Use the Android app.", "Marcó entrada desde un navegador: no comparte la ubicación. Tiene que usar la app de Android.");
  if (abierto.gps === "denied") return di("sin_permiso", "The phone denied the location permission. Settings → Apps → iFloor → Location → Allow all the time.", "El teléfono negó el permiso de ubicación. Ajustes → Apps → iFloor → Ubicación → Permitir siempre.");
  if (abierto.gps === "unavailable") return di("ubicacion_apagada", "Location is turned off on the phone (or it has no GPS). Turn it on in quick settings.", "La ubicación del teléfono está apagada (o no tiene GPS). Se prende en los ajustes rápidos.");
  const bateria = conPunto ? x.ultimo?.battery_pct ?? null : null;
  if (bateria != null && bateria <= BATERIA_AGOTADA_PCT) return di("bateria", `Battery was at ${bateria}% on the last position: the phone probably died.`, `La batería iba al ${bateria}% en la última posición: el teléfono seguramente se apagó.`);
  const apk = installedApkVersion((abierto.app ?? "").replace(/^apk\//, "RDZDeliveries/"));
  if (apk != null && apk < PRIMERA_APK_QUE_SUBE_SOLA) return di("apk_vieja", `Old app (APK ${apk}): it only uploads while the screen is open. Update the app on that phone.`, `App vieja (APK ${apk}): solo sube con la pantalla abierta. Hay que actualizar la app en ese teléfono.`);
  return di("sin_red_o_cerrada", "No signal, app closed or phone off. If it was only signal, the missing track uploads by itself later.", "Sin señal, app cerrada o teléfono apagado. Si solo fue la señal, el recorrido que falta sube solo después.");
}

/** «42m», «3h», «6d»: lo que cabe junto al nombre en el panel. */
export function silencioCorto(minutos: number | null): string {
  if (minutos == null) return "";
  if (minutos < 100) return `${minutos}m`;
  return minutos < 48 * 60 ? `${Math.round(minutos / 60)}h` : `${Math.round(minutos / 1440)}d`;
}

import { installedApkVersion } from "@/lib/app-update";
import { pasoLasSiete, seisDelDia } from "@/lib/corte-del-gps";
import { BATERIA_AGOTADA_PCT, esTurnoDeNavegador } from "@/lib/gps-del-turno";
import { metros } from "@/lib/reportes-choferes/rastro";
import { RADIO_DE_PARADA_M } from "@/lib/reportes-choferes/visitas";
import { STALE_AFTER_MIN, type TrackingGap } from "@/lib/tracking-health";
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
  | "turno_olvidado"   // turno automático de otro día: terminó en el corte de aquel día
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
}

const dia = (ms: number) => isoInTZ(new Date(ms));

/** null = no hay nada que decir: reporta, acaba de empezar, no está trabajando, o ya pasaron las 7 PM (se apaga solo). */
export function silencioDelGps(x: DatosDelSilencio): SilencioDeGps | null {
  if (pasoLasSiete(x.ahora)) return null;
  const hoy = dia(x.ahora);
  const deHoy = x.marcas.filter((m) => m <= x.ahora && dia(m) === hoy);
  const sinCerrar = x.turnos.find((s) => !s.ended_at) ?? null;
  const olvidado = !!sinCerrar && turnoAutomaticoVencido({ note: sinCerrar.note, diaDeInicio: dia(Date.parse(sinCerrar.started_at)), hoy });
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

  // Un turno a mano de otro día está apagado a propósito hasta la primera orden de hoy (`turnoEnciendeElGps`): no es un fallo.
  if (!olvidado && dia(inicio) < hoy && !deHoy.length) return null;
  if (olvidado) {
    return di("turno_olvidado", `Shift left open since ${dia(inicio)}. It closes when the driver opens the app.`,
      `Turno abierto desde el ${dia(inicio)}. Se cierra cuando el chofer abra la app.`, false);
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

/** Un renglón del aviso «no están reportando su ubicación» del Gestor. */
export interface AvisoDeSilencio { driverId: string; driver: string; quietForMin: number | null; motivo: MotivoDeSilencio; en: string; es: string; /** Lo que dice su turno abierto (app, estado del GPS…), para `porQueNoReporta` (D-714). */ hueco: HuecoDelTurno | null }
type HuecoDelTurno = Pick<TrackingGap, "driverId" | "app" | "gps" | "desde" | "bateria">;

/** Hasta cuántos minutos antes de las 6 PM un último punto en una tienda cuenta como «ya llegó». */
const LLEGO_ANTES_MIN = 10;

/**
 * La lista del aviso del Gestor (D-541.5): los choferes en turno que callan (`huecos`, de `trackingGaps`), cada uno con su
 * porqué, y además los que hoy marcan órdenes sin haber abierto turno (iPhone o navegador), que ese filtro no puede ver.
 *
 * Nada que no pida hacer algo: ni desde las 7 PM, ni un turno olvidado de otro día, ni —desde las 6— quien calló estando en una
 * tienda (se apaga al llegar). Aquí vale cualquier tienda: a esa hora la suya no se conoce en la pantalla, y es una hora.
 */
export function avisosDeSilencio(x: {
  ahora: number;
  huecos: readonly HuecoDelTurno[];
  /** Los choferes que esta pantalla puede ver. */
  choferes: readonly { id: string; full_name: string }[];
  turnos: readonly (DatosDelSilencio["turnos"][number] & { driver_id: string })[];
  ubicaciones: readonly { driver_id: string; recorded_at: string; lat: number; lng: number; battery_pct?: number | null }[];
  eventos: readonly { created_by?: string | null; kind: string; created_at: string }[];
  tiendas: readonly { lat?: number | null; lng?: number | null }[];
}): AvisoDeSilencio[] {
  if (pasoLasSiete(x.ahora)) return [];
  const enHueco = new Map(x.huecos.map((h) => [h.driverId, h]));
  const seis = seisDelDia(dia(x.ahora));
  const out: AvisoDeSilencio[] = [];
  for (const c of x.choferes) {
    let ultimo: (typeof x.ubicaciones)[number] | null = null;
    for (const u of x.ubicaciones) if (u.driver_id === c.id && (!ultimo || Date.parse(u.recorded_at) > Date.parse(ultimo.recorded_at))) ultimo = u;
    const s = silencioDelGps({
      ahora: x.ahora, ultimo, turnos: x.turnos.filter((t) => t.driver_id === c.id),
      marcas: x.eventos.filter((e) => e.created_by === c.id && (e.kind === "picked_up" || e.kind === "delivered")).map((e) => Date.parse(e.created_at)),
    });
    if (!s?.hayQueHacer || (s.motivo !== "sin_turno" && !enHueco.has(c.id))) continue;
    const u = ultimo;
    if (u && x.ahora >= seis && Date.parse(u.recorded_at) >= seis - LLEGO_ANTES_MIN * 60_000
      && x.tiendas.some((t) => t.lat != null && t.lng != null && metros(u, { lat: t.lat, lng: t.lng }) <= RADIO_DE_PARADA_M)) continue;
    out.push({ driverId: c.id, driver: c.full_name, quietForMin: s.minutos, motivo: s.motivo, en: s.en, es: s.es, hueco: enHueco.get(c.id) ?? null });
  }
  return out.sort((a, b) => (b.quietForMin ?? Infinity) - (a.quietForMin ?? Infinity));
}

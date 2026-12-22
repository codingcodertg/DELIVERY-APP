import { BUSINESS_TZ, isoInTZ } from "@/lib/utils";
import { formateadorDeFecha } from "@/lib/formateador";
import { limpiaRastro, metros } from "@/lib/reportes-choferes/rastro";
import { instanteDePared } from "@/lib/recruiting/hora-de-brownsville";
import { vale, visitasA, PERMANENCIA_MIN_S, RADIO_DE_PARADA_M } from "@/lib/reportes-choferes/visitas";

// ============================================================
// Cuándo se APAGA el GPS del chofer cada día, y hasta el día siguiente.
//
// El dueño (2026-12-21): «si hay una orden sin entregar a las 7pm o cuando llegue a la tienda de mcallen a las 6 se apaga y
// hasta el dia siguiente». Y de los choferes con base en otra tienda: «si a ellos tambien».
//
//  1. A las 7:00 PM de Texas, siempre, quede lo que quede.
//  2. Desde las 6:00 PM, al llegar a SU tienda (donde termina ese día, `extremosDelChofer`). Llegar es lo mismo que en los
//     Reportes de choferes: 150 m y 2 minutos (`visitas.ts`). Pasar por su tienda antes de las 6 no apaga nada; seguir en ella
//     a las 6, sí. Sin tienda conocida, o sin puntos, solo vale la regla 1.
//
// `corteDelGps` es la ÚNICA regla: la usan la ingesta, /api/gps/corte (y por ella el teléfono). No se guarda en ningún sitio:
// sale del reloj y de los puntos ya guardados, así que recargar, otro teléfono u otra carga no la deshacen.
//
// Puro: sin React, sin red, sin reloj propio.
// ============================================================

export const HORA_TOPE = 19;
export const HORA_DE_TIENDA = 18;
/** Desde cuántos minutos antes de las 6 se miran los puntos: para reconocer al que ya estaba en la tienda. */
export const MARGEN_ANTES_DE_LAS_SEIS_MIN = 10;

const enPunto = (dia: string, hora: number): number => instanteDePared(`${dia}T${String(hora).padStart(2, "0")}:00`)!.getTime();

/** Las 7:00 PM de Texas de ese día (AAAA-MM-DD), en ms. */
export const topeDelDia = (dia: string): number => enPunto(dia, HORA_TOPE);
/** Las 6:00 PM de Texas de ese día, en ms. */
export const seisDelDia = (dia: string): number => enPunto(dia, HORA_DE_TIENDA);
/** El día de Texas de un instante. */
export const diaDelPunto = (ms: number): string => isoInTZ(new Date(ms));
/** La hora (0-23) de Texas de un instante. */
export const horaDelPunto = (ms: number): number =>
  Number(formateadorDeFecha("en-US", { timeZone: BUSINESS_TZ, hour: "numeric", hourCycle: "h23" }).format(new Date(ms))) % 24;

/** ¿Es de las 7 PM en adelante (hasta medianoche)? La regla 1 a solas, sin leer nada. */
export const pasoLasSiete = (ms: number): boolean => horaDelPunto(ms) >= HORA_TOPE;
/** ¿Es de 6 a 7 PM, el único rato en que importa la tienda? */
export const esLaHoraDeLaTienda = (ms: number): boolean => horaDelPunto(ms) === HORA_DE_TIENDA;

export interface PuntoDelChofer { recorded_at: string; lat: number; lng: number; accuracy_m?: number | null }
export interface CorteDelGps {
  /** El último instante que se guarda, en ms. */
  hasta: number;
  motivo: "tope" | "tienda";
}

/** Un punto con más error que esto no prueba que esté en la tienda. Es el mismo filtro con que se guardan (D-835). */
export const PRECISION_MAX_M = 65;

/**
 * Cuándo se apaga el GPS de un chofer ese día. `tienda`: el pin de donde termina (null = no se sabe). `puntos`: los suyos de
 * esa tarde, en cualquier orden.
 *
 * Con la llegada confirmada, el corte es el primer punto EN la tienda que la confirma (2 minutos en ella y ya pasadas las 6):
 * los puntos hasta ahí se guardan, y con ellos solos esta misma cuenta vuelve a dar el mismo corte. Por eso no vale uno de
 * fuera del círculo entre dos de dentro (el temblor del GPS): sin el que volvió a entrar, que se tira, no habría llegada.
 */
export function corteDelGps(x: { dia: string; tienda: { lat: number; lng: number } | null; puntos: readonly PuntoDelChofer[] }): CorteDelGps {
  const tope = topeDelDia(x.dia), seis = seisDelDia(x.dia), tienda = x.tienda;
  if (tienda) {
    const buenos = x.puntos.filter((p) => p.accuracy_m == null || p.accuracy_m <= PRECISION_MAX_M).map((p) => ({ t: Date.parse(p.recorded_at), lat: p.lat, lng: p.lng }));
    const puntos = limpiaRastro(buenos).filter((p) => p.t < tope);
    for (const v of visitasA({ fuente: "telefono", puntos }, tienda)) {
      if (v.salida < seis || !vale(v)) continue;
      const confirmada = Math.max(seis, v.llegada + PERMANENCIA_MIN_S * 1000);
      const punto = puntos.find((p) => p.t >= confirmada && p.t <= v.salida && metros(p, tienda) <= RADIO_DE_PARADA_M);
      if (punto) return { hasta: punto.t, motivo: "tienda" };
    }
  }
  return { hasta: tope - 1, motivo: "tope" };
}

/**
 * La oficina le cambió la tienda DESPUÉS del corte: con la nueva la cuenta ya no lo ve, pero lo guardado acaba justo en el punto
 * que confirmó la llegada a otra. `cambiada`: cuándo se tocó su base por última vez (ms). Sin un cambio posterior a ese último
 * punto no dice nada: estar en la tienda de otro no apaga.
 */
export function corteAntesDelCambio(x: { dia: string; tiendas: readonly { lat: number; lng: number }[]; guardados: readonly PuntoDelChofer[]; cambiada: number }): CorteDelGps | null {
  const ultimo = x.guardados.reduce((m, p) => Math.max(m, Date.parse(p.recorded_at)), 0);
  if (!ultimo || x.cambiada <= ultimo) return null;
  for (const tienda of x.tiendas) {
    const c = corteDelGps({ dia: x.dia, tienda, puntos: x.guardados });
    if (c.motivo === "tienda" && c.hasta === ultimo) return c;
  }
  return null;
}

/** ¿Ese instante cae después del corte de su día? */
export const despuesDelCorte = (ms: number, corte: CorteDelGps): boolean => ms > corte.hasta;

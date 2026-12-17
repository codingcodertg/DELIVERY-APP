/**
 * El ÚNICO cálculo de las cifras del puntaje de un chofer (junta del 16-dic, Robert: «217 over here, 197, 122, 197 …
 * it doesn't make sense»). La tabla de /driver-kpis (celda, valor para ordenar y `title`), la ficha del chofer y el aviso
 * semanal leen de aquí; ninguna pantalla vuelve a dividir por su cuenta.
 *
 *   App use   = órdenes que marcó él (recogida o entrega)  ÷ órdenes asignadas
 *   Accuracy  = órdenes que marcó en tiempo real            ÷ órdenes que marcó él   (el MISMO número de arriba)
 *   Efficiency= minutos esperados ÷ minutos reales (GPS), entre 0 y 1
 *   Score     = (App use % + Accuracy %) × Efficiency        (máx. 200; sin Efficiency, × 1 y se dice)
 *
 * Puro: sin base, sin React.
 */
import type { KpiDeChofer } from "./kpi-de-choferes";
import type { UsoDeChofer } from "./uso-de-la-app";
import { nivelDeScoring, pctDeEficiencia, puntajeDeScoring, type NivelDeScoring } from "./metas-de-choferes";

export interface DesgloseDelChofer {
  asignadas: number;
  marcadasPorEl: number;
  enTiempoReal: number;
  porOtro: number;
  sinDato: number;
  /** De las que marcó él: hechas a más de 500 m (cuentan en Uso, no en Precisión). */
  lejos: number;
  tarde: number;
  sinVerificar: number;
  enDiaLibre: number;
  usoPct: number | null;
  precisionPct: number | null;
  /** Efficiency 0–1 (null = ningún día con GPS). */
  eficiencia: number | null;
  eficienciaPct: number | null;
  esperadosMin: number;
  realesMin: number;
  diasConEficiencia: number;
  diasConParadas: number;
  /** El factor que multiplica: la Efficiency, o 1 si no hay dato. */
  factor: number;
  sinEficiencia: boolean;
  puntaje: number | null;
  nivel: NivelDeScoring | null;
  /** «(62 + 61) × 0.95 = 117» — la cuenta, tal cual. */
  cuenta: string | null;
}

export function desgloseDelChofer(k: Pick<KpiDeChofer, "eficiencia" | "diasConEficiencia" | "diasConParadas" | "detalle"> | undefined, u: UsoDeChofer | undefined): DesgloseDelChofer {
  const conEf = (k?.detalle ?? []).filter((x) => x.eficiencia != null);
  const eficiencia = k?.eficiencia ?? null;
  const usoPct = u?.usoPct ?? null, precisionPct = u?.precisionPct ?? null;
  const puntaje = puntajeDeScoring(usoPct, precisionPct, eficiencia);
  const factor = eficiencia == null ? 1 : Math.max(0, Math.min(1, eficiencia));
  return {
    asignadas: u?.asignadas ?? 0,
    marcadasPorEl: u?.porEl ?? 0,
    enTiempoReal: u?.enTiempoReal ?? 0,
    porOtro: u?.porOtro ?? 0,
    sinDato: u?.sinDato ?? 0,
    lejos: u?.lejos ?? 0,
    tarde: u?.tarde ?? 0,
    sinVerificar: u?.sinVerificar ?? 0,
    enDiaLibre: u?.enDiaLibre ?? 0,
    usoPct,
    precisionPct,
    eficiencia,
    eficienciaPct: pctDeEficiencia(eficiencia),
    esperadosMin: conEf.reduce((s, x) => s + (x.esperadosMin ?? 0), 0),
    realesMin: conEf.reduce((s, x) => s + (x.realesMin ?? 0), 0),
    diasConEficiencia: k?.diasConEficiencia ?? 0,
    diasConParadas: k?.diasConParadas ?? 0,
    factor,
    sinEficiencia: eficiencia == null,
    puntaje,
    nivel: nivelDeScoring(puntaje),
    cuenta: puntaje == null ? null : `(${usoPct} + ${precisionPct}) × ${factor.toFixed(2)} = ${puntaje}`,
  };
}

import type { NotifSeed } from "@/lib/notifications";
import { textoDelAvisoSemanal } from "@/lib/kpi-metas-aviso";
import { METRICAS, domingoDeLaSemana, resumenDeMetrica, type Area, type IdMetrica, type Resumen } from "@/lib/kpi-metas";
import type { UsoDeChofer } from "@/lib/uso-de-la-app";
import { META_PCT_APP } from "@/lib/metas-de-choferes";
import { desgloseDelChofer } from "@/lib/puntaje-de-choferes";

// ============================================================
// El aviso SEMANAL de metas (2026-12-12): cada lunes a las 8 de Texas, a cada chofer y a cada persona de almacén,
// SOLO su propio resultado de la semana que acaba de cerrar (domingo a sábado), en los dos idiomas (la campana enseña
// el de su perfil). El texto es el de `kpi-metas-aviso.ts`; las cifras, las mismas de 🎯 Mis metas (`kpi-metas.ts`).
// A los choferes se les añade «Uso de la app» y «Precisión de la app» de esa semana, con las reglas de
// `uso-de-la-app.ts` (las de /driver-kpis).
//
// Lo corre `/api/cron/avisos-diarios` (pg_cron cada hora, boleto de un solo uso, migración 386): `trabajosDeLaHora`
// lo pone el lunes a las 8, 9 y 10 de Texas; el reclamo del día en `avisos_de_corte` (`diario:metas_semana`) deja
// que solo una corrida mande, y si la carga falla se suelta el reclamo para que la hora siguiente lo reintente.
// Aquí solo el plan, sin base: lo prueba `aviso-semanal-metas.test.ts`.
// ============================================================

export const KIND_METAS_DE_LA_SEMANA = "weekly_goals";
export const DIA_DEL_AVISO_SEMANAL = "Mon";
/** Las horas de Texas en que se intenta (la primera manda; las otras solo si la primera falló). */
export const HORAS_DEL_AVISO_SEMANAL: readonly number[] = [8, 9, 10];

type Series = ReadonlyMap<IdMetrica, ReadonlyMap<string, number | null>>;

/** El domingo de la semana que el aviso cuenta: la ÚLTIMA cerrada (la anterior a la de `hoy`). */
export function semanaDelAviso(hoy: string): string {
  const d = domingoDeLaSemana(hoy);
  return new Date(Date.parse(d + "T00:00:00Z") - 7 * 86_400_000).toISOString().slice(0, 10);
}

export interface PersonaDelAviso { id: string; full_name: string; area: Area }

/** La línea de Uso / Precisión de un chofer (vacía si no tuvo órdenes asignadas esa semana). */
export function lineaDeUso(u: UsoDeChofer | undefined, lang: "en" | "es"): string {
  if (!u || !u.asignadas) return "";
  const p = (v: number | null) => (v == null ? "—" : `${v}%`);
  // Puntaje: el mismo cálculo de /driver-kpis (`desgloseDelChofer`). Aquí sin Efficiency (el servidor del aviso no lee
  // el GPS de toda la semana): × 1, como «sin dato» en la pantalla.
  const d = desgloseDelChofer(undefined, u), pts = d.puntaje, nv = d.nivel;
  const score = pts == null || !nv ? "" : lang === "es" ? ` Puntaje: ${pts} ${nv.icono} ${nv.es}.` : ` Score: ${pts} ${nv.icono} ${nv.en}.`;
  return lang === "es"
    ? `Uso de la app: ${p(u.usoPct)} (${u.asignadas} asignadas) · Precisión de la app: ${p(u.precisionPct)} (de ${u.porEl} que marcaste). Meta: ${META_PCT_APP}%.${score}`
    : `App use: ${p(u.usoPct)} (${u.asignadas} assigned) · App accuracy: ${p(u.precisionPct)} (of ${u.porEl} you marked). Goal: ${META_PCT_APP}%.${score}`;
}

/** Los resúmenes que la persona ve de sí misma (sin las métricas que solo ve gerencia). */
export function resumenesPropios(p: PersonaDelAviso, series: Series, semana: string, hoy: string, aMano: ReadonlyMap<string, number>): Resumen[] {
  return METRICAS.filter((m) => m.area === p.area && !m.soloEquipo)
    .map((m) => resumenDeMetrica(m, series.get(m.id) ?? new Map(), semana, hoy, aMano.get(`${p.id}:${m.id}`) ?? null));
}

/**
 * Una fila de campana por persona con algo que contar esa semana. Quien no tuvo NINGÚN dato (vacaciones, recién
 * llegado sin trabajo) no recibe nada: un «0 de 0» no le sirve a nadie.
 */
export function planAvisoSemanal(args: {
  personas: readonly PersonaDelAviso[];
  seriesDe: (p: PersonaDelAviso) => Series;
  usoDe: (p: PersonaDelAviso) => UsoDeChofer | undefined;
  aMano: ReadonlyMap<string, number>;
  hoy: string;
}): NotifSeed[] {
  const semana = semanaDelAviso(args.hoy);
  const seeds: NotifSeed[] = [];
  for (const p of args.personas) {
    const rs = resumenesPropios(p, args.seriesDe(p), semana, args.hoy, args.aMano);
    const uso = p.area === "driver" ? args.usoDe(p) : undefined;
    const conDato = rs.some((r) => r.actual != null) || !!uso?.asignadas;
    if (!conDato) continue;
    const arma = (lang: "en" | "es") => {
      const { titulo, cuerpo } = textoDelAvisoSemanal(p.full_name, rs, lang);
      const linea = lineaDeUso(uso, lang);
      return `${titulo}: ${linea ? linea + " " : ""}${cuerpo}`;
    };
    seeds.push({ user_id: p.id, delivery_id: null, order_no: null, kind: KIND_METAS_DE_LA_SEMANA, message: arma("en"), message_es: arma("es") });
  }
  return seeds;
}

/**
 * Solo para el demo local (`NEXT_PUBLIC_LOCAL_MODE`): series de 13 semanas inventadas pero estables, para ver la pantalla
 * de metas con base, rachas y mejor semana. Nunca se usa con base de verdad (lo decide la página).
 */
import { METRICAS, type Area, type IdMetrica } from "./kpi-metas";

const base: Partial<Record<IdMetrica, number>> = {
  ch_paradas: 38, ch_paradas_dia: 8, ch_a_tiempo: 86, ch_pod: 93, ch_min_parada: 34, ch_muerto_dia: 40, ch_fallidas: 1, ch_millas: 610, ch_marcas_tarde: 12,
  al_listas: 42, al_pallets: 95, al_a_tiempo: 78, al_prep_horas: 5.5, al_respuesta_min: 70, al_tarde: 4,
};

function semilla(s: string) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 13), 1274126177)) >>> 0) / 4294967296; }

export function seriesDeDemo(persona: string, area: Area, semanas: readonly string[], hoy: string): Map<IdMetrica, Map<string, number | null>> {
  const azar = semilla(persona);
  const out = new Map<IdMetrica, Map<string, number | null>>();
  for (const m of METRICAS.filter((x) => x.area === area)) {
    const b = base[m.id] ?? 10;
    const serie = new Map<string, number | null>();
    semanas.forEach((s, i) => {
      const tendencia = 1 + (m.mejorSiSube ? 1 : -1) * 0.012 * i;
      let v = b * tendencia * (0.88 + azar() * 0.24);
      if (i === semanas.length - 1 && m.volumen) v *= Math.min(1, (Date.parse(hoy) - Date.parse(s)) / (7 * 86_400_000) + 0.15);
      serie.set(s, m.unidad === "%" ? Math.min(100, Math.round(v)) : m.unidad === "h" ? Math.round(v * 10) / 10 : Math.round(v));
    });
    out.set(m.id, serie);
  }
  return out;
}

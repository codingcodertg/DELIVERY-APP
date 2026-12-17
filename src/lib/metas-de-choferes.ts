/**
 * Las constantes de «Driver KPIs – Phase 1 Orders» (la especificación de Robert en su Notion, 2026-12-14), en UN solo
 * lugar: los colores de Uso / Precisión, los niveles del Scoring y la fórmula de Efficiency. Puro.
 */

// ---- Colores de los porcentajes (Uso y Precisión de la app). Meta 90 (luego 95): se cambia AQUÍ y en ningún otro lado.
export const META_PCT_APP = 90;
/** Desde aquí (y por debajo de la meta) es amarillo; por debajo, rojo. */
export const AMARILLO_PCT_APP = 75;
export type ColorDePct = "verde" | "amarillo" | "rojo";
/** El color de un % ya redondeado: verde ≥ meta, amarillo ≥ 75, rojo debajo. Sin dato, null. */
export function colorDePct(p: number | null | undefined): ColorDePct | null {
  if (p == null || !Number.isFinite(p)) return null;
  return p >= META_PCT_APP ? "verde" : p >= AMARILLO_PCT_APP ? "amarillo" : "rojo";
}
export const CSS_DE_COLOR: Record<ColorDePct, string> = { verde: "var(--green)", amarillo: "#b45309", rojo: "var(--red)" };

// ---- Scoring (Robert: READY). Escala 0–200. Fórmula de Robert (junta del 16-dic): Score = (App use % + Accuracy %) ×
// Efficiency, con Efficiency entre 0 y 1: 100 % + 100 % × 1 = 200 (el máximo); 100 + 100 × 0.5 = 100 (amarillo).
export interface NivelDeScoring { desde: number; color: string; en: string; es: string; horas: number | null; icono: string; bono: boolean }
export const NIVELES_DE_SCORING: readonly NivelDeScoring[] = [
  { desde: 0, color: "#111827", en: "Black · suspended", es: "Negro · suspendido", horas: null, icono: "💀", bono: false },
  { desde: 30, color: "#dc2626", en: "Red · 30 h/wk", es: "Rojo · 30 h/sem", horas: 30, icono: "🐴", bono: false },
  { desde: 60, color: "#eab308", en: "Yellow · 40 h/wk", es: "Amarillo · 40 h/sem", horas: 40, icono: "🐴", bono: false },
  { desde: 120, color: "#16a34a", en: "Green · 45 h/wk", es: "Verde · 45 h/sem", horas: 45, icono: "🐎", bono: false },
  { desde: 180, color: "#2563eb", en: "Blue · 52 h/wk + bonus", es: "Azul · 52 h/sem + bono", horas: 52, icono: "🏎️", bono: true },
];
/** El máximo del puntaje: 100 % de uso + 100 % de precisión, × 1 de Efficiency. */
export const PUNTAJE_MAXIMO = 200;
/**
 * Puntaje (Robert, junta del 16-dic) = (Uso % + Precisión %) × Efficiency (0–1). Se calcula con los % YA redondeados
 * que se enseñan, para que la cuenta de la ficha dé exacto. Sin Efficiency (ningún día con GPS) se usa × 1 y la
 * pantalla lo dice («sin dato de Efficiency»). Sin Uso o sin Precisión, sin puntaje. Nunca pasa de 200.
 */
export function puntajeDeScoring(usoPct: number | null | undefined, precisionPct: number | null | undefined, eficiencia: number | null | undefined): number | null {
  if (usoPct == null || precisionPct == null) return null;
  const factor = eficiencia == null ? 1 : Math.max(0, Math.min(1, eficiencia));
  return Math.min(PUNTAJE_MAXIMO, Math.round((usoPct + precisionPct) * factor));
}

/** El nivel de un puntaje (cortes 30 / 60 / 120 / 180; el corte entra en el nivel de arriba). */
export function nivelDeScoring(puntaje: number | null | undefined): NivelDeScoring | null {
  if (puntaje == null || !Number.isFinite(puntaje) || puntaje < 0) return null;
  return [...NIVELES_DE_SCORING].reverse().find((n) => puntaje >= n.desde) ?? null;
}

// ---- Efficiency (Robert: READY; volteada por el dueño el 2026-12-14). Efficiency = minutos esperados ÷ minutos reales:
// MÁS ALTO = MEJOR. 1.00 (100 %) = justo lo esperado; 1.25 (125 %) = más rápido de lo esperado; 0.80 (80 %) = más lento.
export const MIN_POR_PALLET_CLIENTE = 7;
export const MIN_POR_PALLET_INTERTIENDA = 6;
export const MIN_POR_PARADA = 5;
/** Un «día» real (GPS) de más de esto no es un día de trabajo (rastro de días distintos): sin puntaje. */
export const MAX_MIN_REALES_DEL_DIA = 16 * 60;

/** «12 min», «1 h 5 min», «1 hour 12 mins» → minutos. Ilegible o vacío → null. */
export function minutosDeManejo(texto: string | null | undefined): number | null {
  const s = String(texto ?? "").toLowerCase();
  const h = s.match(/(\d+(?:\.\d+)?)\s*h/);
  const m = s.match(/(\d+(?:\.\d+)?)\s*m/);
  if (!h && !m) return null;
  const v = (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
  return Number.isFinite(v) ? v : null;
}

/** Minutos esperados de UNA parada: manejo planeado + pallets × (7 cliente | 6 intertienda) + 5. Sin manejo planeado, null. */
export function minutosEsperados(p: { manejoMin: number | null; pallets: number; intertienda: boolean }): number | null {
  if (p.manejoMin == null) return null;
  return p.manejoMin + p.pallets * (p.intertienda ? MIN_POR_PALLET_INTERTIENDA : MIN_POR_PALLET_CLIENTE) + MIN_POR_PARADA;
}

/**
 * Efficiency = esperados ÷ reales, a 2 decimales, ENTRE 0 Y 1 (Robert, 16-dic: «if you're 100 % efficient … × 1»).
 * Más rápido de lo esperado se queda en 1 (100 %): no compensa uso o precisión bajos. Sin alguno de los dos (o ≤ 0), null.
 */
export function puntajeDeEficiencia(esperados: number | null, reales: number | null): number | null {
  if (esperados == null || reales == null || esperados <= 0 || reales <= 0) return null;
  return Math.min(1, Math.round((esperados / reales) * 100) / 100);
}

/** El puntaje como porcentaje entero (1.07 → 107). */
export const pctDeEficiencia = (p: number | null | undefined): number | null => (p == null ? null : Math.round(p * 100));

// ---- Manejo planeado cuando la orden no trae `route_duration` (sin llamar a Google).
// Medido el 2026-12-14 sobre las órdenes de los últimos 60 días que sí traen ruta de Google:
//   · velocidad media = mediana de route_miles ÷ route_duration en 961 órdenes = 39.5 mph;
//   · factor de carretera = mediana de route_miles ÷ línea recta (recogida → entrega) en 602 órdenes = 1.41.
export const VELOCIDAD_MEDIA_MPH = 39.5;
export const FACTOR_DE_CARRETERA = 1.41;

/** Minutos de manejo estimados entre dos puntos: línea recta × FACTOR_DE_CARRETERA ÷ VELOCIDAD_MEDIA_MPH. */
export function manejoEstimadoMin(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = (g: number) => (g * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  const millas = (2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)))) / 1609.344;
  return Math.round((millas * FACTOR_DE_CARRETERA / VELOCIDAD_MEDIA_MPH) * 60);
}

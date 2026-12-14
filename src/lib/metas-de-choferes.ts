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

// ---- Scoring (Robert: READY). Escala 0–180+, NO 0–100. La FÓRMULA del puntaje no está definida (ni en su Notion ni
// en el hub): aquí solo los niveles. Hasta que se defina, la pantalla enseña la leyenda y «puntaje: pendiente».
export interface NivelDeScoring { desde: number; color: string; en: string; es: string; horas: number | null; icono: string; bono: boolean }
export const NIVELES_DE_SCORING: readonly NivelDeScoring[] = [
  { desde: 0, color: "#111827", en: "Black · suspended", es: "Negro · suspendido", horas: null, icono: "💀", bono: false },
  { desde: 30, color: "#dc2626", en: "Red · 30 h/wk", es: "Rojo · 30 h/sem", horas: 30, icono: "🐴", bono: false },
  { desde: 60, color: "#eab308", en: "Yellow · 40 h/wk", es: "Amarillo · 40 h/sem", horas: 40, icono: "🐴", bono: false },
  { desde: 120, color: "#16a34a", en: "Green · 45 h/wk", es: "Verde · 45 h/sem", horas: 45, icono: "🐎", bono: false },
  { desde: 180, color: "#2563eb", en: "Blue · 52 h/wk + bonus", es: "Azul · 52 h/sem + bono", horas: 52, icono: "🏎️", bono: true },
];
/** El nivel de un puntaje (cortes 30 / 60 / 120 / 180; el corte entra en el nivel de arriba). */
export function nivelDeScoring(puntaje: number | null | undefined): NivelDeScoring | null {
  if (puntaje == null || !Number.isFinite(puntaje) || puntaje < 0) return null;
  return [...NIVELES_DE_SCORING].reverse().find((n) => puntaje >= n.desde) ?? null;
}

// ---- Efficiency (Robert: READY). Score = 1 ÷ (minutos esperados ÷ minutos reales) = reales ÷ esperados.
// OJO: así escrita, MÁS ALTO = MÁS LENTO (1.0 = justo lo esperado; 1.3 = tardó 30 % más).
export const MIN_POR_PALLET_CLIENTE = 7;
export const MIN_POR_PALLET_INTERTIENDA = 6;
export const MIN_POR_PARADA = 5;
/** Un «día» de más de esto (primera → última marca) no es un día de trabajo (marcas de días distintos): sin puntaje. */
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

/** Score = 1 ÷ (esperados ÷ reales), a 2 decimales. Sin alguno de los dos (o ≤ 0), null. */
export function puntajeDeEficiencia(esperados: number | null, reales: number | null): number | null {
  if (esperados == null || reales == null || esperados <= 0 || reales <= 0) return null;
  return Math.round((1 / (esperados / reales)) * 100) / 100;
}

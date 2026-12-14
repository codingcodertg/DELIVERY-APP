// ============================================================
// Tiempos de servicio: cuánto dura cargar en la tienda y descargar con el cliente.
//
// FUENTE: medido por GPS, 451 visitas del 4 nov al 13 dic de 2026 (aprobado por el dueño, 14 dic 2026).
//   · Carga en tienda:    p50 22 min, p75 32. Casi no crece con pallets: ≈ 21 fijos + 0.6/pallet.
//   · Descarga en cliente: p50 15 min, p75 27. ≈ 15 fijos + 0.8/pallet.
//   · Carga por tienda (p50): Pharr 16, Weslaco 19, McAllen 25, Edinburg 25, Brownsville 36.
// Modelo elegido (redondeado a favor de que no se quede corto):
//   carga    = 18 fijos + 1 por pallet + ajuste de la tienda, nunca menos de 20 (RELOAD_MIN).
//   descarga = 12 fijos + 1 por pallet.
// Antes era pallets × minutos-por-pallet de Ajustes (4 y 5): 1 pallet costaba 4 min y 20 pallets 100,
// lo contrario de lo medido. Las claves de Ajustes `pickup_min_per_pallet`/`delivery_min_per_pallet`
// ya no entran en el cálculo.
// Todas las constantes del modelo viven aquí y solo aquí.
// ============================================================

/** Minutos fijos de cada carga en la tienda. */
export const CARGA_FIJA_MIN = 18;
/** Minutos de carga por cada pallet. */
export const CARGA_POR_PALLET_MIN = 1;
/** Lo mínimo que dura una carga (mismo valor que RELOAD_MIN y la recarga mínima del motor). */
export const CARGA_MINIMA_MIN = 20;
/** Minutos fijos de cada descarga con el cliente. */
export const DESCARGA_FIJA_MIN = 12;
/** Minutos de descarga por cada pallet. */
export const DESCARGA_POR_PALLET_MIN = 1;

/** Minutos de más al cargar en cada tienda (las lentas medidas por GPS). Las que no están: 0. */
export const AJUSTE_CARGA_POR_TIENDA: Readonly<Record<string, number>> = {
  pharr: 0,
  weslaco: 0,
  mcallen: 8,
  edinburg: 8,
  brownsville: 8,
};

function clave(tienda: string | null | undefined): string {
  return String(tienda ?? "").toLowerCase().replace(/[^a-z]/g, "");
}

/** El ajuste de carga de una tienda por su nombre ("McAllen", "Mc Allen", "BROWNSVILLE"…). */
export function ajusteDeCarga(tienda: string | null | undefined): number {
  const k = clave(tienda);
  if (!k) return 0;
  for (const [nombre, min] of Object.entries(AJUSTE_CARGA_POR_TIENDA)) if (k.includes(nombre)) return min;
  return 0;
}

/** Minutos enteros (el resultado es TIEMPO, no pallets: los pallets nunca se redondean). */
const aMinutos = (m: number): number => Math.round(m);

function pallets(n: number | null | undefined): number {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Minutos de carga de una orden en su tienda. */
export function minutosDeCarga(nPallets: number | null | undefined, tienda?: string | null): number {
  return Math.max(CARGA_MINIMA_MIN, aMinutos(CARGA_FIJA_MIN + ajusteDeCarga(tienda) + CARGA_POR_PALLET_MIN * pallets(nPallets)));
}

/** Minutos de descarga de una orden con el cliente. */
export function minutosDeDescarga(nPallets: number | null | undefined): number {
  return aMinutos(DESCARGA_FIJA_MIN + DESCARGA_POR_PALLET_MIN * pallets(nPallets));
}

/** Lo fijo de UNA visita de carga a esa tienda (se cobra una vez por visita, no por orden). */
export function cargaFijaDeTienda(tienda: string | null | undefined): number {
  return CARGA_FIJA_MIN + ajusteDeCarga(tienda);
}

/** Lo que una orden suma a la visita de carga: solo la parte por pallet (lo fijo va en `cargaFijaDeTienda`). */
export function cargaPorPalletsMin(nPallets: number | null | undefined): number {
  return aMinutos(CARGA_POR_PALLET_MIN * pallets(nPallets));
}

/** Los minutos de una visita de carga: lo fijo de la tienda más lo de cada orden, nunca menos de `CARGA_MINIMA_MIN`. */
export function minutosDeVisitaDeCarga(fijaMin: number, sumaPorPallets: number, minimaMin: number = CARGA_MINIMA_MIN): number {
  return Math.max(minimaMin, aMinutos(fijaMin + sumaPorPallets));
}

type ConPallets = { actual_pallets?: number | null; est_pallets?: number | null };
function palletsDe(o: ConPallets | null | undefined): number {
  return pallets(o?.actual_pallets ?? o?.est_pallets);
}

/** La descarga de una orden para medir rutas: por sus pallets (modelo GPS); sin pallets, lo que diga su `delivery_duration`. */
export function descargaDeLaOrdenMin(o: (ConPallets & { delivery_duration?: string | null }) | null | undefined, textoAMinutos: (t: string | null | undefined) => number): number {
  const p = palletsDe(o);
  return p > 0 ? minutosDeDescarga(p) : textoAMinutos(o?.delivery_duration);
}

/** Lo que una orden suma a su visita de carga para medir rutas (la parte por pallet). */
export function cargaDeLaOrdenMin(o: ConPallets | null | undefined): number {
  return cargaPorPalletsMin(palletsDe(o));
}

/** Las dos duraciones en el texto que se guarda (`pickup_duration`, `delivery_duration`). Sin pallets: vacías, como antes. */
export function duracionesDeLaOrden(nPallets: number | null | undefined, tienda?: string | null): { pickup_duration: string; delivery_duration: string } {
  if (!pallets(nPallets)) return { pickup_duration: "", delivery_duration: "" };
  return { pickup_duration: `${minutosDeCarga(nPallets, tienda)} min`, delivery_duration: `${minutosDeDescarga(nPallets)} min` };
}

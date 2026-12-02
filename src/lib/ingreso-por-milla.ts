/**
 * Revenue / Mile (Roberto, ayuda desde Entregas «/»: «For admin, include the Revenue/ Mile»). SOLO el admin lo ve.
 *
 * El ingreso de una orden es su `delivery_fee` (lo mismo que suma «revenue» en los KPIs del Panel, `analytics.ts`), y
 * sus millas, `route_miles` (recogida → entrega). Para una ruta: la suma de las tarifas de sus paradas ÷ las millas
 * medidas de la ruta. Sin millas (0, null, negativas) no hay cociente: «—».
 */
import type { UserRole } from "./types";

export const veIngresoPorMilla = (rol: UserRole | null | undefined): boolean => rol === "admin";

export function ingresoPorMilla(ingreso: number | null | undefined, millas: number | null | undefined): number | null {
  const m = Number(millas);
  const i = Number(ingreso);
  if (ingreso == null || millas == null || !Number.isFinite(m) || !Number.isFinite(i) || m <= 0) return null;
  return Math.round((i / m) * 100) / 100;
}

export const textoPorMilla = (v: number | null): string => (v == null ? "—" : `$${v.toFixed(2)}/mi`);

/** La suma de las tarifas de una lista de órdenes (las sin tarifa cuentan 0). */
export const ingresoDe = (ordenes: readonly { delivery_fee?: number | null }[]): number =>
  ordenes.reduce((s, d) => s + (Number(d.delivery_fee) || 0), 0);

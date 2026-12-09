/**
 * «Reporte por vendedor» (junta con Roberto, 2026-12-08 [00:45:03]): «salesperson, how much they charged, how much
 * they should have charged, and how much was lost». Por vendedor, en el rango y las tiendas del Panel.
 *
 * Reglas (decididas aquí, a la vista en la pantalla):
 * - Población: órdenes de tipos que cobran tarifa (`cobraTarifa`, la misma regla que el mínimo de ventas), sin
 *   canceladas ni rechazadas. Los traslados no cobran y no entran.
 * - Vendedor: `orderOwner` (el Sales Rep elegido en la orden; si no, quien la creó).
 * - «Debió cobrar»: la tabla vigente de `pricing.ts` (zona × tramo de millas), con el precio CON DESCUENTO solo si la
 *   orden tiene marcado «Discounted delivery fee». Sin recargo de mismo día (no se sabe de fechas pasadas si aplicó).
 * - La tabla vigente entró el 2026-12-03 (D-1265). Una orden con fecha de entrega anterior se cobró con otra tabla:
 *   no se evalúa, se cuenta aparte («antes de la tarifa»), para no inventar pérdidas.
 * - Sin millas válidas o sin dirección no hay precio: «sin cálculo», nunca $0.
 * - «Perdido» = suma de lo que faltó en cada orden cobrada de menos. Lo cobrado de más va aparte, no se resta.
 */
import type { Delivery } from "@/lib/types";
import type { OrderTypeRules } from "@/lib/required";
import { orderOwner } from "@/lib/utils";
import { cobraTarifa } from "@/lib/tarifa-minima";
import { deliveryFee, zonaPorCiudad, localCities } from "@/lib/pricing";
import { zonaDelPunto } from "@/lib/zonas-de-entrega";
import { ciudadDeEntrega } from "@/lib/ciudad-de-entrega";
import { millasImposibles } from "@/lib/distancia-plausible";
import { redondeaDinero } from "@/lib/totales";
import type { Settings } from "@/lib/types";

/** Desde cuándo vale la tabla de `pricing.ts` (D-1265, PR #1064). */
export const TARIFA_VIGENTE_DESDE = "2026-12-03";

export type OrdenEvaluada = {
  id: string;
  cobrado: number;
  /** null = sin cálculo o antes de la tarifa. */
  debio: number | null;
  motivo: "ok" | "antes" | "sin-calculo";
};

/** Lo que debió cobrarse por una orden con la tabla vigente, o por qué no se puede decir. */
export function debioCobrar(
  d: Pick<Delivery, "delivery_address" | "route_miles" | "delivery_lat" | "delivery_lng" | "delivery_date" | "fee_discounted">,
  s?: Partial<Settings> | null,
): { debio: number | null; motivo: OrdenEvaluada["motivo"] } {
  if (!d.delivery_date || d.delivery_date < TARIFA_VIGENTE_DESDE) return { debio: null, motivo: "antes" };
  if (!(d.delivery_address || "").trim() || d.route_miles == null || millasImposibles(d.route_miles)) return { debio: null, motivo: "sin-calculo" };
  const zona = zonaDelPunto(d.delivery_lat, d.delivery_lng) ?? zonaPorCiudad(ciudadDeEntrega(d.delivery_address, localCities(s)), s);
  return { debio: deliveryFee(d.route_miles, zona, d.fee_discounted ? "discount" : "list"), motivo: "ok" };
}

export type FilaVendedor = {
  id: string | null;
  vendedor: string;
  tiendas: string[];
  ordenes: number;
  cobrado: number;
  /** Solo de las órdenes evaluables. */
  evaluadas: number;
  cobradoEvaluado: number;
  debio: number;
  perdido: number;
  deMas: number;
  /** Órdenes cobradas por debajo de la tabla. */
  bajoTabla: number;
  sinCalculo: number;
  antes: number;
  conDescuento: number;
  millas: number;
};

const vacia = (id: string | null, vendedor: string): FilaVendedor => ({
  id, vendedor, tiendas: [], ordenes: 0, cobrado: 0, evaluadas: 0, cobradoEvaluado: 0, debio: 0, perdido: 0, deMas: 0,
  bajoTabla: 0, sinCalculo: 0, antes: 0, conDescuento: 0, millas: 0,
});

/** Una fila por vendedor, ordenadas por lo perdido (más arriba quien más dejó de cobrar). */
export function tarifaPorVendedor(
  ordenes: readonly Delivery[],
  nombreDe: (id: string | null) => string | null,
  opts: { reglas?: OrderTypeRules; settings?: Partial<Settings> | null } = {},
): FilaVendedor[] {
  const filas = new Map<string, FilaVendedor>();
  for (const d of ordenes) {
    if (d.stage === "canceled" || d.stage === "rejected") continue;
    if (!cobraTarifa(d.order_type, opts.reglas)) continue;
    const id = orderOwner(d);
    const clave = id ?? "";
    const nombre = nombreDe(id) ?? (id ? `? ${id.slice(0, 8)}` : "—");
    const f = filas.get(clave) ?? vacia(id, nombre);
    filas.set(clave, f);
    const cobrado = Number(d.delivery_fee) || 0;
    f.ordenes++;
    f.cobrado += cobrado;
    if (d.store && !f.tiendas.includes(d.store)) f.tiendas.push(d.store);
    if (d.fee_discounted) f.conDescuento++;
    if (d.route_miles != null && !millasImposibles(d.route_miles)) f.millas += Number(d.route_miles) || 0;
    const { debio, motivo } = debioCobrar(d, opts.settings);
    if (motivo === "antes") { f.antes++; continue; }
    if (debio == null) { f.sinCalculo++; continue; }
    f.evaluadas++;
    f.cobradoEvaluado += cobrado;
    f.debio += debio;
    if (cobrado < debio) { f.perdido += debio - cobrado; f.bajoTabla++; }
    else if (cobrado > debio) f.deMas += cobrado - debio;
  }
  return [...filas.values()]
    .map((f) => ({ ...f, cobrado: redondeaDinero(f.cobrado), cobradoEvaluado: redondeaDinero(f.cobradoEvaluado), debio: redondeaDinero(f.debio),
      perdido: redondeaDinero(f.perdido), deMas: redondeaDinero(f.deMas), millas: Math.round(f.millas * 10) / 10, tiendas: [...f.tiendas].sort() }))
    .sort((a, b) => b.perdido - a.perdido || b.cobrado - a.cobrado || a.vendedor.localeCompare(b.vendedor));
}

/** La fila «Total» de la tabla. */
export function totalDeVendedores(filas: readonly FilaVendedor[]): FilaVendedor {
  const t = vacia(null, "Total");
  for (const f of filas) {
    t.ordenes += f.ordenes; t.cobrado += f.cobrado; t.evaluadas += f.evaluadas; t.cobradoEvaluado += f.cobradoEvaluado;
    t.debio += f.debio; t.perdido += f.perdido; t.deMas += f.deMas; t.bajoTabla += f.bajoTabla; t.sinCalculo += f.sinCalculo;
    t.antes += f.antes; t.conDescuento += f.conDescuento; t.millas += f.millas;
  }
  return { ...t, cobrado: redondeaDinero(t.cobrado), cobradoEvaluado: redondeaDinero(t.cobradoEvaluado), debio: redondeaDinero(t.debio),
    perdido: redondeaDinero(t.perdido), deMas: redondeaDinero(t.deMas), millas: Math.round(t.millas * 10) / 10 };
}

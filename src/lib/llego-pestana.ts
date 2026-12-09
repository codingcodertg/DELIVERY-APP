import type { Delivery } from "@/lib/types";
import { orderTypeRule, type OrderTypeRules } from "@/lib/required";
import { normalizaLugar } from "@/lib/order-endpoints";
import { pasoAnterior } from "@/lib/relevo";
import { ordenesDeVentaDe } from "@/lib/formulario-nuevo-borrador";

/**
 * La pestaña «Arrived» / «Llegó» de Órdenes (D-NEXT, redefinida el 2026-12-09). Roberto (ayuda af40946f): «The arrived tab
 * counts the orders that arrived from another store but are pending to be delivered to customer. It gets removed from the
 * tab once it moves to preparing or other stage. Arrived acts like Programmed but programmed is when you do have stock
 * since the beginning.»
 *
 * Así que «llegó» es una ORDEN DE CLIENTE (no el viaje tienda-a-tienda) que:
 *  · está en Programmed (`approved`) — al pasar a Preparing u otra etapa, sale;
 *  · su material venía de otra tienda y YA llegó. Hay dos maneras de que una orden de cliente espere material, sin columna nueva:
 *      1. Customer Sales Order (377): la factura tiene órdenes de venta (filas con `sales_order_of` = su id). Llegó cuando
 *         todas las SO no anuladas (al menos una) están entregadas en la tienda.
 *      2. Relevo / Intertienda Customer (256, D-1174): el paso b (`relay_step` ≥ 2) que va al cliente (su tipo no es de
 *         tienda a tienda). Llegó cuando el paso anterior (la intertienda, paso a) está entregado.
 *  · Tiendas: la orden se surte en la tienda a la que llegó (`pickup_name`) o es de esa tienda (`store`); admin y
 *    logística ven todas.
 * Una Transfer por relevo (paso b que acaba en otra tienda) no cuenta: no es una entrega a cliente.
 */
export const PESTANA_LLEGO = "arrived";

/** Cuándo llegó lo último que faltaba (la entrega del paso a o de la última SO), o `null` si todavía no llegó todo. */
export function horaDeLlegadaDelMaterial(d: Delivery, todas: readonly Delivery[], reglas: OrderTypeRules | undefined): string | null {
  if (orderTypeRule(d.order_type, reglas).storeToStore === true) return null;
  const hora = (x: Delivery) => x.pod_delivered_at || x.delivery_date || "";
  if ((d.relay_step ?? 0) >= 2) {
    const a = pasoAnterior(todas, d);
    return a && a.stage === "delivered" ? hora(a) : null;
  }
  if (d.sales_order_of) return null;
  const so = ordenesDeVentaDe(todas, d.id).filter((s) => s.stage !== "canceled");
  if (!so.length || so.some((s) => s.stage !== "delivered")) return null;
  return so.map(hora).sort().pop() ?? "";
}

/**
 * Las órdenes de cliente cuyo material ya llegó de otra tienda y siguen en Programmed. `misTiendas` = `null` → todas
 * (admin, logística); lista vacía → ninguna. Tiendas normalizadas (`normalizaLugar`). Lo más recién llegado, primero.
 */
export function ordenesQueLlegaron(
  ordenes: readonly Delivery[],
  opts: { reglas: OrderTypeRules | undefined; misTiendas: readonly string[] | null },
): Delivery[] {
  const out: { d: Delivery; h: string }[] = [];
  for (const d of ordenes) {
    if (d.stage !== "approved") continue;
    if (opts.misTiendas !== null) {
      const donde = [normalizaLugar(d.pickup_name), normalizaLugar(d.store)];
      if (!donde.some((t) => t && opts.misTiendas!.includes(t))) continue;
    }
    const h = horaDeLlegadaDelMaterial(d, ordenes, opts.reglas);
    if (h !== null) out.push({ d, h });
  }
  return out.sort((a, b) => b.h.localeCompare(a.h)).map((x) => x.d);
}

import type { Delivery } from "@/lib/types";
import { orderTypeRule, type OrderTypeRules } from "@/lib/required";
import { normalizaLugar } from "@/lib/order-endpoints";

/**
 * La pestaña «Arrived» / «Llegó» de Órdenes (D-NEXT). Roberto, junta del 2026-12-08 [00:35:09], en el Deliveries Hub:
 * «Maybe we can call it arrived. So they can program the delivery of the stuff that arrived.»
 *
 * Qué cuenta como «llegó» — se usa el estado que YA existe, sin columna nueva:
 *  · Es un viaje que TERMINA en una tienda: un tipo de tienda a tienda (regla `storeToStore`, p. ej. Intertienda o
 *    Transfer) o el paso A de un relevo / Intertienda Customer (`relay_step = 1`, que siempre acaba en la tienda de relevo).
 *  · Su destino (`delivery_name`) es una de las tiendas de quien mira (admin y logística: todas).
 *  · Está en la etapa `delivered`: el chofer la dejó en la tienda. La hora de llegada es `pod_delivered_at` (la entrega),
 *    no `arrived_at` (026), que marca cuándo el chofer llegó a la parada aunque todavía no la hubiera dejado.
 *  · Llegó en los últimos `DIAS_LLEGO` días (por `pod_delivered_at`, o el día de entrega si no hay hora), para que la
 *    lista sea «lo que acaba de llegar y hay que programar», no todo el historial.
 */
export const PESTANA_LLEGO = "arrived";
export const DIAS_LLEGO = 7;

/** ¿Este viaje termina en una tienda? */
export function terminaEnTienda(d: Pick<Delivery, "order_type" | "relay_step">, reglas: OrderTypeRules | undefined): boolean {
  if (d.relay_step === 1) return true;
  return orderTypeRule(d.order_type, reglas).storeToStore === true;
}

/** Cuándo llegó: la entrega real, o el día de entrega si no hay hora. */
export function horaDeLlegada(d: Pick<Delivery, "pod_delivered_at" | "delivery_date">): string | null {
  return d.pod_delivered_at || d.delivery_date || null;
}

/**
 * Las órdenes que llegaron a las tiendas de quien mira. `misTiendas` = `null` → todas las tiendas (admin, logística);
 * lista vacía → ninguna. Las tiendas van normalizadas (`normalizaLugar`). Ordenadas de la más reciente a la más vieja.
 */
export function ordenesQueLlegaron(
  ordenes: readonly Delivery[],
  opts: { reglas: OrderTypeRules | undefined; misTiendas: readonly string[] | null; ahora?: Date; dias?: number },
): Delivery[] {
  const ahora = opts.ahora ?? new Date();
  const desde = new Date(ahora.getTime() - (opts.dias ?? DIAS_LLEGO) * 86_400_000);
  const desdeDia = desde.toISOString().slice(0, 10);
  const out = ordenes.filter((d) => {
    if (d.stage !== "delivered") return false;
    if (!terminaEnTienda(d, opts.reglas)) return false;
    const destino = normalizaLugar(d.delivery_name);
    if (!destino) return false;
    if (opts.misTiendas !== null && !opts.misTiendas.includes(destino)) return false;
    const h = horaDeLlegada(d);
    if (!h) return false;
    return h.length <= 10 ? h >= desdeDia : new Date(h).getTime() >= desde.getTime();
  });
  return out.sort((a, b) => (horaDeLlegada(b) ?? "").localeCompare(horaDeLlegada(a) ?? ""));
}

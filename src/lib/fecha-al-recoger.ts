import { hoyCentral } from "@/lib/hoy-central";

/**
 * Junta 16-dic (Robert): había órdenes en «picked up» SIN fecha de entrega (FW594, Intertienda de noviembre).
 * Se aprueban con «fecha pendiente» a propósito, pero ningún paso a `picked_up` ponía la fecha, así que la orden quedaba
 * en el camión sin día y no salía en ninguna ruta ni en el tablero del día. Al recogerla, la fecha es HOY (Texas).
 *
 * No toca: otra etapa, una orden que ya trae fecha, una escritura que ya manda su propia `delivery_date`, ni un paso de
 * relevo (`guard_relevo_fecha` cuida el orden de fechas entre pasos; ahí decide la oficina).
 */
export function fechaAlRecoger(
  actual: { delivery_date?: string | null; relay_step?: number | null; customer_pickup?: boolean } | null | undefined,
  etapa: string,
  extra: Record<string, unknown> | null | undefined,
  ahora: Date = new Date(),
): { delivery_date: string } | null {
  if (etapa !== "picked_up" || !actual) return null;
  if (actual.delivery_date) return null;
  if (actual.relay_step != null) return null;
  if (actual.customer_pickup) return null; // la recoge el cliente: el día se lo pone la entrega (474)
  if (extra && "delivery_date" in extra) return null;
  return { delivery_date: hoyCentral(ahora) };
}

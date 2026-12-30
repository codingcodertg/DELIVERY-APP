import { canDeliver, ordersLikeOfficeManager, puedeEntregarYa } from "@/lib/constants";
import type { Delivery, Profile } from "@/lib/types";

/**
 * «Sales Order for Customer Pickup» (dueño, 2026-12-30): el material viene de otras tiendas (sus SO, como siempre) y el
 * CLIENTE LO RECOGE en la tienda. Es una orden de cliente con `deliveries.customer_pickup` = true (474): no se adivina por
 * la dirección vacía, que también la tiene vacía una orden a medio llenar.
 *
 * Nunca lleva día, chofer ni puesto en la ruta (la base lo repite, `guard_recoge_cliente`): por eso no la ve el motor ni el
 * cupo. Al recogerla queda `delivered`, con el día de hoy (473).
 */
type ConRecogida = Pick<Partial<Delivery>, "customer_pickup">;

export const recogeElCliente = (d: ConRecogida | null | undefined): boolean => d?.customer_pickup === true;

/** Las que sí van en ruta: lo que lee el Gestor de Rutas. */
export const sinLasQueRecogenEnTienda = <T extends ConRecogida>(ordenes: T[]): T[] =>
  (ordenes.some(recogeElCliente) ? ordenes.filter((d) => !recogeElCliente(d)) : ordenes);

/**
 * ¿La base ya tiene la 474? Sin ella la lista no baja la columna, y el tipo no se ofrece. Quien aún no ve ninguna orden no lo
 * puede saber por la lista: `null`, y la ficha se lo pregunta a la base.
 */
export function hayRecogidaDelCliente(ordenes: readonly Partial<Delivery>[], local = process.env.NEXT_PUBLIC_LOCAL_MODE === "true"): boolean | null {
  if (local) return true;
  return ordenes.length ? ordenes.some((d) => "customer_pickup" in d) : null;
}

/** Junto al tipo, en la lista, la ficha y el comprobante. */
export const TEXTO_RECOGE_EL_CLIENTE = { en: "Pickup", es: "Recoge en tienda" } as const;

/**
 * Cómo marca esta persona «El cliente la recogió», con los saltos que la base YA le deja (no se abre ninguno):
 *  · `directo`: la oficina desde cualquier etapa aprobada (`puedeEntregarYa`); almacén, si ya está en `picked_up`.
 *  · `con_recogida`: almacén desde «Lista», con sus dos pasos de siempre (recogida y entregada) en un botón.
 *  · `null`: no la marca. Nunca el chofer: no va en su camión.
 */
export function comoMarcaLaRecogida(yo: Pick<Profile, "role" | "permissions">, d: ConRecogida & Pick<Delivery, "stage">): "directo" | "con_recogida" | null {
  if (!recogeElCliente(d) || yo.role === "driver") return null;
  if (puedeEntregarYa(yo.role, d.stage)) return "directo";
  if (ordersLikeOfficeManager(yo.role) || !canDeliver(yo)) return null;
  return d.stage === "picked_up" ? "directo" : d.stage === "ready" ? "con_recogida" : null;
}

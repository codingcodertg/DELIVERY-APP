import { AJUSTES_DE_MUESTRA, ORDEN, ordenesDeMuestra } from "@/lib/chat/muestra-de-registros";
import type { Delivery, Settings } from "@/lib/types";

/**
 * Solo en el demo: las órdenes locales de Entregas no son las del chat (ni su gente), así que se habla de una de las del chat. La
 * misma idea que `idDeLaTarjeta` (useRegistros.tsx), al revés. Fuera del demo devuelve lo que recibe.
 */
export function delDemo(orden: Delivery, stores: Settings["stores"]): { orden: Delivery; stores: Settings["stores"] } {
  if (process.env.NEXT_PUBLIC_LOCAL_MODE !== "true") return { orden, stores };
  return { orden: { ...orden, ...ordenesDeMuestra(Date.now()).find((d) => d.id === ORDEN.entregada) }, stores: AJUSTES_DE_MUESTRA.stores };
}

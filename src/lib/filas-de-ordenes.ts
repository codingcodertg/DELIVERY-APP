import type { Delivery } from "@/lib/types";
import type { OrderTypeRules } from "@/lib/required";
import { facturaPendiente, PESTANA_DOCUMENTO_PENDIENTE } from "@/lib/documento-pendiente";
import { PESTANA_ATRASADAS } from "@/lib/atrasadas";
import { PASTILLA_TODAS } from "@/lib/pastillas-de-ordenes";
import { ordenesSinFecha, PESTANA_FECHA_PENDIENTE } from "@/lib/fecha-pendiente-pestana";
import { PESTANA_LLEGO } from "@/lib/llego-pestana";

/**
 * Las filas de la tabla de Órdenes y las cuentas de sus pastillas, **escritas una vez** (D-384).
 *
 * Vivían en dos `useMemo` de la pantalla, uno junto al otro, y cada pastilla con lista propia
 * («Factura pendiente», D-313/D-380; «Outdated», D-384) tenía que acordarse de contar sobre la misma
 * lista de la que luego listaba. Eso es exactamente lo que se rompió dos veces: «Programadas 9» con
 * una fila (D-357) y «Invoice pending 3» con una fila (D-380). Aquí la regla se puede probar con
 * datos —pulsar una pastilla enseña tantas filas como decía su número— en vez de solo leyendo el
 * fuente de la pantalla.
 *
 * Lo que decide **qué** entra en cada lista sigue en `ordenesVisibles`; esto solo elige la lista y
 * le aplica la pastilla y el chip de fecha (`pasaElPreset`), que llega de la pantalla.
 */

export type ListasDeOrdenes = {
  /**
   * La lista normal. **Lleva también las atrasadas abiertas** (D-407, *«outdated que también salga
   * en all»*); D-384/D-404 las sacaban de aquí. Por eso cada pastilla de etapa cuenta sus atrasadas.
   */
  visibles: readonly Delivery[];
  /**
   * Lo que ve la pestaña «Factura pendiente»: de ayer en adelante para todos los roles (D-407; antes
   * entraba lo viejo con factura pendiente, D-313), **cortado a las tiendas de quien mira** (D-404).
   * Desde D-465 la orden abierta entra con cualquier fecha; el corte de ayer es para la entregada.
   */
  conPendientes: readonly Delivery[];
  /** Todas las atrasadas abiertas que la persona ve (`vaAAtrasadas`): ayer incluida. Están también en `visibles`. */
  atrasadas: readonly Delivery[];
  /** «Arrived» / «Llegó» (D-NEXT): lo que llegó de otra tienda a las de quien mira (`ordenesQueLlegaron`). Opcional. */
  llegadas?: readonly Delivery[];
};

/** Las filas que enseña la tabla con la pastilla `filtro` puesta. */
export function filasDeOrdenes(
  listas: ListasDeOrdenes,
  filtro: string,
  pasaElPreset: (d: Delivery) => boolean,
  reglas: OrderTypeRules,
): Delivery[] {
  // «Outdated» no es una etapa: enseña las atrasadas de TODAS las etapas abiertas.
  if (filtro === PESTANA_ATRASADAS) return listas.atrasadas.filter(pasaElPreset);
  // «Fecha pendiente» (D-994): las que esperan su día, de todas las etapas vivas. Sin día, el chip de fecha no las corta.
  if (filtro === PESTANA_FECHA_PENDIENTE) return ordenesSinFecha(listas.visibles, listas.conPendientes);
  // «Llegó» (D-NEXT): órdenes de cliente en Programmed cuyo material ya llegó de otra tienda; el chip de fecha no las corta
  // (muchas esperan su día: sin fecha todavía).
  if (filtro === PESTANA_LLEGO) return [...(listas.llegadas ?? [])];
  // Tampoco la de factura pendiente: enseña toda orden sin factura (D-465), de todas las etapas vivas.
  if (filtro === PESTANA_DOCUMENTO_PENDIENTE) {
    return listas.conPendientes.filter((d) => facturaPendiente(d, reglas) && pasaElPreset(d));
  }
  return listas.visibles.filter((d) => (filtro === PASTILLA_TODAS || d.stage === filtro) && pasaElPreset(d));
}

/**
 * El número de cada pastilla.
 *
 * «Todas» y las de etapa cuentan la lista normal pasada por el chip de fecha (D-357). Las dos con
 * lista propia cuentan esa lista, y el chip de fecha **solo cuando se está dentro** (D-380): fuera,
 * el número es el aviso de que hay trabajo que la lista normal no enseña; dentro, describe la lista
 * de debajo. Al entrar coinciden, porque entrar pone el chip en «Todas» (`presetAlElegirPastilla`).
 */
export function cuentasDeOrdenes(
  listas: ListasDeOrdenes,
  filtro: string,
  pasaElPreset: (d: Delivery) => boolean,
  reglas: OrderTypeRules,
): Record<string, number> {
  const enElPreset = listas.visibles.filter(pasaElPreset);
  const c: Record<string, number> = { [PASTILLA_TODAS]: enElPreset.length };
  for (const d of enElPreset) c[d.stage] = (c[d.stage] ?? 0) + 1;
  const pendientes = listas.conPendientes.filter((d) => facturaPendiente(d, reglas));
  c[PESTANA_DOCUMENTO_PENDIENTE] = (filtro === PESTANA_DOCUMENTO_PENDIENTE ? pendientes.filter(pasaElPreset) : pendientes).length;
  c[PESTANA_ATRASADAS] = (filtro === PESTANA_ATRASADAS ? listas.atrasadas.filter(pasaElPreset) : listas.atrasadas).length;
  c[PESTANA_FECHA_PENDIENTE] = ordenesSinFecha(listas.visibles, listas.conPendientes).length;
  c[PESTANA_LLEGO] = (listas.llegadas ?? []).length;
  return c;
}

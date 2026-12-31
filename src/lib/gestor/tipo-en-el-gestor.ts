import { esIntertiendaCliente, TEXTO_DEL_SUBTIPO, type Bilingue } from "@/lib/intertienda-cliente";
import { recogeElCliente, TEXTO_RECOGE_EL_CLIENTE } from "@/lib/recogida-del-cliente";
import { orderTypeRule, type OrderTypeRules } from "@/lib/required";
import type { Delivery } from "@/lib/types";

/**
 * «Intertienda» en el Gestor de Rutas (D-NEXT). El dueño, 2026-12-21: «insteaad of putting intertienda in the routes
 * manager, put if its sales order or stock». Es SOLO lo que se lee: `order_type`, las reglas y las otras apps no cambian.
 *
 *   · Orden de venta: la que cuelga de una factura (`sales_order_of`) o es un paso de Intertienda Customer
 *     (`esIntertiendaCliente`): la mercancía ya está vendida a un cliente.
 *   · Stock: cualquier otra Intertienda (D-1174: las que ya existían cuentan como Stock).
 *
 * No se adivina por la factura, el PO ni las notas. `subtipoDeIntertienda` no sirve de rótulo: da `null` en un relevo normal.
 */
export type TipoDeTraslado = "Sales order" | "Stock";
export type OrdenConTipo = Pick<Partial<Delivery>, "order_type" | "sales_order_of" | "relay_step" | "store" | "pickup_name" | "delivery_name" | "customer_pickup">;

export const TEXTO_DEL_TRASLADO: Record<TipoDeTraslado, Bilingue> = {
  "Sales order": { en: "Sales order", es: "Orden de venta" },
  Stock: TEXTO_DEL_SUBTIPO.stock, // «Stock para tienda» (dueño, 2026-12-28); el VALOR sigue siendo «Stock»
};

/** ¿Su tipo es el de Intertienda? Por su nombre, o por las banderas de Ajustes si se renombró (de tienda a tienda, a la que pide). */
export function esTipoIntertienda(tipo: string | null | undefined, reglas?: OrderTypeRules): boolean {
  if ((tipo ?? "").trim().toLowerCase() === "intertienda") return true;
  const r = orderTypeRule(tipo, reglas);
  return r.storeToStore === true && r.homeIsDestination === true;
}

export const esPasoDeVenta = (d: OrdenConTipo): boolean =>
  esIntertiendaCliente({ order_type: d.order_type ?? null, relay_step: d.relay_step ?? null, store: d.store ?? "", pickup_name: d.pickup_name ?? null, delivery_name: d.delivery_name ?? null });

/** Qué es una Intertienda; `null` si la orden es de otro tipo (Customer, Transfer… se leen como siempre). */
export function tipoDeTraslado(d: OrdenConTipo, reglas?: OrderTypeRules): TipoDeTraslado | null {
  if (!esTipoIntertienda(d.order_type, reglas)) return null;
  return d.sales_order_of || esPasoDeVenta(d) ? "Sales order" : "Stock";
}

/** El valor por el que se ordena y se filtra: no depende del idioma, así que cambiarlo no deja un filtro sin filas. */
export const valorDelTipoEnElGestor = (d: OrdenConTipo, reglas?: OrderTypeRules): string | null => tipoDeTraslado(d, reglas) ?? d.order_type ?? null;

/** Cómo se lee ese valor en la lista del filtro. */
export const etiquetaDelTipoEnElGestor = (valor: unknown, lang: "en" | "es"): string =>
  TEXTO_DEL_TRASLADO[valor as TipoDeTraslado]?.[lang] ?? (String(valor ?? "").trim() || "—");

/** Lo que pinta la celda y se imprime en la hoja de ruta. */
export const tipoEnElGestor = (d: OrdenConTipo, reglas: OrderTypeRules | undefined, lang: "en" | "es"): string => etiquetaDelTipoEnElGestor(valorDelTipoEnElGestor(d, reglas), lang);

/**
 * Fuera del Gestor (Órdenes, encabezado, comprobante): solo la de stock cambia de nombre, a «Stock para tienda» (dueño,
 * 2026-12-28), y la que recoge el cliente dice «· Pickup» (474). La SO de una factura y lo demás se leen con su `order_type`. Nunca para guardar, exportar ni comparar.
 */
export const tipoQueSeLee = (d: OrdenConTipo, reglas: OrderTypeRules | undefined, lang: "en" | "es"): string =>
  tipoDeTraslado(d, reglas) === "Stock" ? TEXTO_DEL_SUBTIPO.stock[lang]
    : recogeElCliente(d) ? [d.order_type, TEXTO_RECOGE_EL_CLIENTE[lang]].filter(Boolean).join(" · ") : (d.order_type ?? "");

/**
 * El rótulo de un valor en el filtro de «Tipo» de Órdenes. El valor es el `order_type` de siempre (los filtros guardados
 * valen igual), así que «Intertienda» trae el stock y también las SO de factura: si hay de las dos, dice los dos nombres.
 */
export function etiquetaDelFiltroDeTipo(valor: unknown, filas: readonly OrdenConTipo[], reglas: OrderTypeRules | undefined, lang: "en" | "es"): string {
  const crudo = String(valor ?? "");
  return [...new Set(filas.filter((d) => (d.order_type ?? "") === crudo).map((d) => tipoQueSeLee(d, reglas, lang)))].sort((a, b) => (a === crudo ? 1 : b === crudo ? -1 : 0)).join(" / ") || crudo || "—";
}

/** Las columnas de Órdenes tal como las usa el Gestor: las mismas, con la de «Tipo» leída de esta manera (celda, orden y filtro). */
export function columnasDeOrdenesEnElGestor<C extends { key: string; value: unknown; cell: unknown }>(columnas: readonly C[], reglas: OrderTypeRules | undefined, lang: "en" | "es"): C[] {
  return columnas.map((c) => (c.key !== "type" ? c : {
    ...c,
    value: (d: Delivery) => valorDelTipoEnElGestor(d, reglas),
    cell: (d: Delivery) => tipoEnElGestor(d, reglas, lang),
    filterLabel: (v: unknown) => etiquetaDelTipoEnElGestor(v, lang),
  }));
}

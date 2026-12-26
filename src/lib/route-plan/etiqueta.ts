import { orderLabel } from "@/lib/utils";
import { numeroDeLaOrden, type TipoDeNumero } from "@/lib/numero-de-la-orden";

/**
 * Cómo se nombra una orden en todo lo del plan de ruta (D-331): su código Y su número de factura.
 *
 * El dueño lo pidió para cada parada —«número de orden, número de factura»— y no estaba: el plan, «Fuera de este plan»,
 * «¿Por qué aquí?», la comparación con la hoja y «Mi ruta» nombraban la orden solo por su código. La factura se lee EN
 * VIVO de la orden (`deliveries`), no de la foto del plan: los planes ya guardados no la llevan, y quien ve el plan ve
 * esas órdenes. Una orden que ya no está a la vista se nombra por el principio de su referencia, como antes.
 */
export type OrdenParaNombrar = { id: string; order_code?: string | null; order_no: number; order_suffix?: string | null; relay_step?: number | null; invoice_num?: string | null; invoices_extra?: readonly (string | null)[] | null; po2: string | null | undefined; devolucion_num?: number | null; devolucion_factura?: string | null };

export function etiquetaDeOrden(d: OrdenParaNombrar, es: boolean): string {
  // D-NEXT: factura, y si no PO, al lado del código (`numeroDeLaOrden`).
  const n = numeroDeLaOrden(d);
  if (n.tipo === "factura") return `#${orderLabel(d)} · ${es ? "Fact." : "Inv."} ${(d.invoice_num ?? "").trim() || n.facturas[0]}`;
  return n.tipo === "po" ? `#${orderLabel(d)} · ${n.texto}` : `#${orderLabel(d)}`;
}

/** `ref` puede ser el id de la orden o el de una de sus cargas (`<id>#b`). */
export function nombraLaOrden(ordenes: readonly OrdenParaNombrar[], ref: string, es: boolean): string {
  const d = ordenes.find((x) => x.id === ref.split("#")[0]);
  return d ? etiquetaDeOrden(d, es) : ref.slice(0, 8);
}

/**
 * Solo el id de la orden (D-434), para la columna ID de la tabla del plan: el dueño, «quiero que haya una columna solo para el
 * id». La factura va en su propia columna. Una orden que ya no está a la vista, por el principio de su referencia, como
 * `nombraLaOrden`.
 *
 * Aquí vivía `destinoDeLaOrden` (D-422), la línea «📍 ciudad · dirección» bajo cada entrega. Se quitó con D-434: la columna
 * «Dirección de entrega» ya lo dice, y el dueño pidió quitar lo repetido.
 */
export function idDeLaOrden(ordenes: readonly OrdenParaNombrar[], ref: string): string {
  const d = ordenes.find((x) => x.id === ref.split("#")[0]);
  return d ? `#${orderLabel(d)}` : ref.slice(0, 8);
}

/**
 * La FACTURA primero, y el ID al lado (D-456). El dueño, 2026-10-01: «It's not showing invoice number / Invoice number is
 * more important», y «not showing invoice en el logistic manager en todas las tablas». En todas las tablas del Gestor —las
 * paradas de cada chofer, el plan, el tablero y la línea de tiempo— lo que nombra la orden es su factura (`principal`), y su
 * código va al lado, más pequeño (`id`). Una orden SIN factura (una intertienda, un borrador) se nombra por su código, en gris
 * (`esFactura: false`), y entonces no hay nada que poner al lado (`id: null`): la misma regla que «Sin asignar» (D-408).
 */
export interface FacturaYId { principal: string; id: string | null; /** Hay factura O PO (no se enseña el ID como suplente). */ esFactura: boolean; tipo: TipoDeNumero }
export function facturaYId(d: Omit<OrdenParaNombrar, "id">): FacturaYId {
  // D-NEXT (2026-12-08): la jerarquía del dueño, factura → PO → ID, vive en `numeroDeLaOrden`. Con factura o PO, el código
  // va al lado, pequeño; sin ninguno, el código es lo principal, en gris. D-898 (256): un paso de relevo, «Tr-<factura>-a».
  const n = numeroDeLaOrden(d);
  const codigo = `#${orderLabel(d)}`;
  return n.tipo === "id" ? { principal: codigo, id: null, esFactura: false, tipo: "id" } : { principal: n.texto, id: codigo, esFactura: true, tipo: n.tipo };
}

/** Lo mismo desde una referencia del plan (el id de la orden o el de una de sus cargas, `<id>#b`). Una orden que ya no está a
 *  la vista, por el principio de su referencia, como `nombraLaOrden`. */
export function facturaYIdDeLaOrden(ordenes: readonly OrdenParaNombrar[], ref: string): FacturaYId {
  const d = ordenes.find((x) => x.id === ref.split("#")[0]);
  return d ? facturaYId(d) : { principal: ref.slice(0, 8), id: null, esFactura: false, tipo: "id" };
}

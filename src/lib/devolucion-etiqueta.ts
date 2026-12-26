/**
 * Cómo se NOMBRA una devolución (migración 440): «DE-170059», «DE-FZ487», y la segunda de la misma orden, «DE-FZ487-2».
 * Sin dependencias, como `relevo-etiqueta`: lo usa `numeroDeLaOrden`, la base de todo lo que pinta un número de orden.
 *
 * Una devolución es una ORDEN NUEVA que recoge donde se entregó la original y la deja en una tienda. Su nombre va escrito en
 * ella (`order_code` ya es «DE-FZ487» y `devolucion_factura` guarda la factura): el chofer puede no ver la original. No es el
 * cambio con regreso (367, parada «R») ni su Transfer de seguimiento (371, `return_of`).
 */

export const PREFIJO_DE_DEVOLUCION = "DE";

export type ConDevolucion = { order_code?: string | null; devolucion_num?: number | null; devolucion_factura?: string | null };

/**
 * ¿Es una devolución? SOLO por su marca, `devolucion_num`, que solo escribe `iniciar_devolucion` (440). Es la que usa toda
 * regla: ventas, KPIs, tarifas, factura/PO, duplicadas, avisos y permisos. El código no vale para eso: lo puede escribir el
 * cliente, y una orden llamada «DE-123» saldría de las cuentas. Sin la columna (la 440 sin aplicar), nada es devolución.
 */
export const esDevolucion = (d: Pick<ConDevolucion, "devolucion_num"> | null | undefined): boolean => (d?.devolucion_num ?? 0) > 0;

/** ¿El TEXTO de un número se lee como el de una devolución? Solo para escribirlo (dónde va el guion de la letra). NUNCA en una regla. */
export const numeroConFormaDeDevolucion = (numero: string | number | null | undefined): boolean => /^DE-[^ ]*\d/.test(String(numero ?? ""));

/** El código de una devolución, para escribirlo donde solo llega `order_code` y no su marca; `null` si no lo es. NUNCA en una regla. */
export const codigoDeDevolucion = (codigo: string | null | undefined): string | null => (numeroConFormaDeDevolucion(codigo) ? codigo!.trim() : null);

/** «DE-170059», y desde la segunda «DE-170059-2». `null` si la original no tenía factura: entonces la nombra su código. */
export function facturaDeLaDevolucion(d: ConDevolucion): string | null {
  const f = (d.devolucion_factura ?? "").trim();
  if (!f || !esDevolucion(d)) return null;
  const n = d.devolucion_num ?? 1;
  return `${PREFIJO_DE_DEVOLUCION}-${f}${n > 1 ? `-${n}` : ""}`;
}

/** Lo que dice la pastilla. */
export const PASTILLA_DE_DEVOLUCION = { en: "Return", es: "Devolución" } as const;

/** Texto extra para los buscadores: «de-170059», «de-fz487», «return», «devolución». El número de la original va dentro. */
export function textoDeDevolucionParaBuscar(d: ConDevolucion): string {
  if (!esDevolucion(d)) return "";
  return [d.order_code, facturaDeLaDevolucion(d), PASTILLA_DE_DEVOLUCION.en, PASTILLA_DE_DEVOLUCION.es, "devolucion"].filter(Boolean).join(" ").toLowerCase();
}

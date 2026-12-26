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
 * ¿Es una devolución? Por su marca; y por su código cuando la fila no trae la marca (consultas que solo piden el código).
 * Un código normal son dos letras y tres cifras, sin guion: nunca es «DE-» y un número.
 */
export const esDevolucion = (d: Pick<ConDevolucion, "order_code" | "devolucion_num"> | null | undefined): boolean =>
  !!d && ((d.devolucion_num ?? 0) > 0 || /^DE-[^ ]*\d/.test(d.order_code ?? ""));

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

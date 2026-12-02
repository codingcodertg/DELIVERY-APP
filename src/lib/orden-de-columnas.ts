/**
 * El ORDEN de las columnas de la tabla de Órdenes, elegido por cada persona (D-332). El dueño: «let me rearrange
 * the columns».
 *
 * El orden se guarda APARTE de qué columnas se ven. No es un capricho: los arrays de columnas visibles que ya hay
 * guardados están en el orden en que alguien fue marcando casillas (`[...cols, clave]`), no en un orden que nadie
 * eligiera. Si el array de visibles mandara también en el orden, a todo el que ya tiene algo guardado —y a ventas
 * entera, por `settings.sales_columns`— se le recolocarían las columnas solas. Así que: sin orden guardado, el
 * canónico, exactamente como hasta hoy; nadie nota nada hasta que pulsa una flecha.
 *
 * Y de propina: ocultar una columna y volver a mostrarla no le hace perder su sitio.
 */

/** El orden de TODAS las columnas para esta persona: lo guardado —sin lo que ya no existe ni repetidas—, y al final,
 *  en su orden canónico, las que lo guardado no conoce (una columna nueva entra al final). */
/**
 * El ORDEN de partida de las columnas de Órdenes (D-347). El dueño mandó una captura de su tabla —PO, Tipo, Cuenta,
 * Etapa, Tienda, Fecha, Pallets, Chofer, Dirección, Ventanas— y pidió: «make everybodies order table view look like
 * this». El orden de quien no ha movido nada es el del catálogo, así que se ordena el catálogo y no cada pantalla. Las
 * que la captura no lleva (SO, Factura, Contacto, Costo) quedan junto a su vecina natural. Quien ya ordenó las suyas
 * (`_orden`, D-332) conserva su orden.
 */
// «priority» (D-412) va junto a la etapa: las dos dicen en qué está la orden y qué urge. Nadie la ve hasta que la marca
// en ⚙ (no está en ningún juego por defecto), así que ponerla aquí no mueve la tabla de nadie.
export const ORDEN_DE_PARTIDA: readonly string[] = ["po", "so", "invoice", "type", "account", "contact", "stage", "priority", "store", "pickup_from", "input_date", "date", "pallets", "fee", "rpm", "driver", "rep", "address", "windows"];

/** Ordena el catálogo EN SU SITIO y lo devuelve. Una columna que falte en la lista se va al final: no desaparece. */
export function enOrdenDePartida<T extends { key: string }>(catalogo: T[]): T[] {
  const puesto = (k: string) => { const i = ORDEN_DE_PARTIDA.indexOf(k); return i < 0 ? ORDEN_DE_PARTIDA.length : i; };
  return catalogo.sort((x, y) => puesto(x.key) - puesto(y.key));
}

export function ordenEfectivo(canonicas: readonly string[], guardado: readonly string[] | null | undefined): string[] {
  const existen = new Set(canonicas);
  const suyo = [...new Set(guardado ?? [])].filter((k) => existen.has(k));
  const ya = new Set(suyo);
  return [...suyo, ...canonicas.filter((k) => !ya.has(k))];
}

/** Las columnas que se PINTAN: las visibles, en el orden de la persona. */
export function columnasEnOrden(visibles: readonly string[], orden: readonly string[]): string[] {
  const si = new Set(visibles);
  return orden.filter((k) => si.has(k));
}

/**
 * Sube (-1) o baja (+1) una columna un puesto ENTRE LAS VISIBLES, que es lo que la persona ve moverse: si entre dos
 * columnas visibles hay una oculta, una pulsación salta por encima de ella en vez de no hacer nada aparente.
 * En el tope no pasa nada. Una clave desconocida, tampoco. Devuelve siempre una lista nueva.
 */
export function mueveColumna(orden: readonly string[], clave: string, delta: -1 | 1, visibles?: readonly string[]): string[] {
  const r = [...orden];
  const i = r.indexOf(clave);
  if (i < 0) return r;
  const cuenta = visibles ? new Set(visibles) : null;
  // Una columna oculta se mueve de a un puesto; una visible, hasta la siguiente visible.
  const salta = (k: string) => !!cuenta && cuenta.has(clave) && !cuenta.has(k);
  let j = i + delta;
  while (j >= 0 && j < r.length && salta(r[j])) j += delta;
  if (j < 0 || j >= r.length) return r;
  r.splice(i, 1);
  r.splice(j, 0, clave);
  return r;
}

/**
 * Arrastrar una cabecera y soltarla sobre otra (D-661; el dueño: «i want to be able to rearrange the columns by
 * dragging»). La de destino le CEDE su sitio: arrastrada hacia la derecha, queda justo detrás del destino; hacia la
 * izquierda, justo delante. Es lo que se ve al soltar: la columna acaba donde estaba aquella.
 *
 * Trabaja sobre el orden ENTERO (visibles y ocultas), el mismo que guardan las flechas de «⚙ Columnas». Una clave que
 * no está en el orden —la `#`, que va fija y no está en el selector— no mueve nada, ni como arrastrada ni como
 * destino; soltarla sobre sí misma, tampoco. Devuelve siempre una lista nueva, como `mueveColumna`.
 */
export function colocaColumna(orden: readonly string[], clave: string, destino: string): string[] {
  const i = orden.indexOf(clave), j = orden.indexOf(destino);
  if (i < 0 || j < 0 || i === j) return [...orden];
  const r = orden.filter((k) => k !== clave);
  const d = r.indexOf(destino);
  r.splice(i < j ? d + 1 : d, 0, clave);
  return r;
}

/**
 * Tras qué columna pintada va la columna de la página (`columnaExtra` de `OrdersTable`, D-551): el índice de
 * `despuesDe` entre las que se ven, y si esa no se ve (o no se dijo), la última. `-1` sin columnas.
 * Almacén la pone tras «Etapa»: el siguiente paso al lado de la etapa en la que está.
 */
export function columnaExtraTras(pintadas: readonly string[], despuesDe: string | undefined): number {
  if (despuesDe == null) return -1;
  const i = pintadas.indexOf(despuesDe);
  return i >= 0 ? i : pintadas.length - 1;
}

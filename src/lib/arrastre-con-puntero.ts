/**
 * ARRASTRAR UNA PARADA CON EL PUNTERO (2026-12-12). El dueño, con un video: agarra una fila de la tabla de paradas del
 * Gestor, la mueve, y «no se mueve». El arrastre de antes era el del navegador (HTML5 `draggable`): depende del bucle de
 * arrastre del sistema operativo, de la imagen fantasma que pinta el navegador, de `dragover` y `drop` llegando a la
 * fila correcta y de que nada lo cancele por el camino. Cuando algo de eso falla, no pasa NADA y nadie dice por qué.
 *
 * Ahora la fila se arrastra con eventos de puntero, que son los mismos que un clic: lo que sigue al ratón lo pinta la
 * página (una tarjeta con la parada), la raya dice dónde cae, la caja se desplaza sola cerca de sus bordes (arriba,
 * abajo y a los lados) y, si la parada no puede ir ahí, se dice ANTES de soltar y al soltar.
 *
 * Aquí va lo que se decide sin pantalla, para que lo prueben las pruebas; la página solo lo conecta al DOM.
 */

/** Cuántos píxeles hay que mover el puntero, con el botón pulsado, para que empiece el arrastre (menos es un clic). */
export const UMBRAL_DE_ARRASTRE = 5;

export function superaElUmbral(dx: number, dy: number, umbral = UMBRAL_DE_ARRASTRE): boolean {
  return dx * dx + dy * dy >= umbral * umbral;
}

/** Dónde se soltaría: una fila pendiente de una ruta, una fila ya entregada (solo admin), o la ruta entera (su tarjeta o su
 *  fila del panel «Choferes y rutas»: al final de su lista). */
export type DestinoDelPuntero =
  | { tipo: "fila"; ruta: string; indice: number }
  | { tipo: "hecha"; ruta: string; orden: string }
  | { tipo: "ruta"; ruta: string };

/** Lo mínimo de un elemento del DOM que hace falta para leer el destino (así se prueba sin navegador). */
export interface ElementoConDatos {
  closest(selector: string): { getAttribute(nombre: string): string | null } | null;
}

/**
 * El destino bajo el puntero, por los atributos que la página pone en las filas y las tarjetas:
 *   · `data-suelta-ruta` + `data-suelta-indice`: una fila pendiente (toma su puesto);
 *   · `data-suelta-hecha-ruta` + `data-suelta-hecha-orden`: una entrega ya hecha (D-1118, solo admin);
 *   · `data-suelta-en-ruta` (el panel) o `data-tarjeta-de-ruta` (la tarjeta): la ruta, al final.
 * Lo más cercano manda: una fila dentro de la tarjeta es la fila, no la tarjeta.
 */
export function destinoBajoElPuntero(el: ElementoConDatos | null): DestinoDelPuntero | null {
  if (!el) return null;
  const fila = el.closest("[data-suelta-ruta][data-suelta-indice]");
  if (fila) {
    const ruta = fila.getAttribute("data-suelta-ruta");
    const indice = Number(fila.getAttribute("data-suelta-indice"));
    if (ruta && Number.isInteger(indice) && indice >= 0) return { tipo: "fila", ruta, indice };
  }
  const hecha = el.closest("[data-suelta-hecha-ruta][data-suelta-hecha-orden]");
  if (hecha) {
    const ruta = hecha.getAttribute("data-suelta-hecha-ruta");
    const orden = hecha.getAttribute("data-suelta-hecha-orden");
    if (ruta && orden) return { tipo: "hecha", ruta, orden };
  }
  const panel = el.closest("[data-suelta-en-ruta]");
  const enPanel = panel?.getAttribute("data-suelta-en-ruta");
  if (enPanel) return { tipo: "ruta", ruta: enPanel };
  const tarjeta = el.closest("[data-tarjeta-de-ruta]");
  const enTarjeta = tarjeta?.getAttribute("data-tarjeta-de-ruta");
  if (enTarjeta) return { tipo: "ruta", ruta: enTarjeta };
  return null;
}

/** Por qué no puede ir ahí, en las palabras del aviso; `null` si puede. */
export type MotivoDeBloqueo = { en: string; es: string } | null;

/** La raya de soltar: arriba de la fila si la parada viene de más abajo (o de otra ruta); abajo si viene de más arriba. */
export function ladoDeLaRaya(desde: { ruta: string; indice: number }, sobre: { ruta: string; indice: number }): "arriba" | "abajo" {
  return desde.ruta === sobre.ruta && desde.indice < sobre.indice ? "abajo" : "arriba";
}

/**
 * Desplazamiento a lo ANCHO mientras se arrastra (la tabla de paradas es más ancha que su caja): la misma curva que el de
 * arriba/abajo (`velocidadDeAutoScroll`), con la x del puntero y los bordes izquierdo y derecho de la caja.
 */
export { velocidadDeAutoScroll as velocidadDeAutoScrollLateral } from "./mover-a-parada";

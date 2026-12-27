/**
 * iFloor Chat · el tono de las iniciales de una persona. Es el MISMO reparto que `avatarColor` del hub (la misma persona cae
 * siempre en la misma familia de color), pero aquí sale un número y el color lo pone chat.css, oscurecido lo justo para que
 * las iniciales blancas se lean (4,5:1 o más). Cuatro de los siete colores del hub no llegaban.
 */
export const TONOS = 7;
export function tonoDe(nombre: string): number {
  let h = 0;
  for (let i = 0; i < (nombre || "").length; i++) h = (h * 31 + nombre.charCodeAt(i)) >>> 0;
  return h % TONOS;
}

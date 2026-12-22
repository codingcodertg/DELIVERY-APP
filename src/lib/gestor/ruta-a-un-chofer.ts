import type { ParadaDeLaLista } from "@/lib/lista-unica";
import { conLosRelevosEnOrden, type AntesDe } from "./relevo-en-la-ruta";

/** «Asignar ruta a…»: la ruta temporal entera va DETRÁS de lo que el chofer ya llevaba, las dos en su orden (D-443). Es lo que
 *  dice el aviso, lo que se escribe y lo que queda: no se vuelve a colocar ninguna. Una sola excepción: un paso a de relevo cuyo
 *  paso b ya llevaba el chofer entra justo delante de ese b (D-994). */
export function rutaDetrasDeLaSuya(suya: readonly ParadaDeLaLista[], temporal: readonly ParadaDeLaLista[], antesDe: AntesDe): ParadaDeLaLista[] {
  const llegan = new Set(temporal.flatMap((p) => (p.tipo === "D" ? [p.orden] : [...p.ordenes])));
  return [...conLosRelevosEnOrden([...suya, ...temporal], llegan, antesDe)];
}

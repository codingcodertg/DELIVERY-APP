import type { ParadaDeLaLista } from "@/lib/lista-unica";

/** «Asignar ruta a…»: la ruta temporal entera va DETRÁS de lo que el chofer ya llevaba, las dos en su orden (D-443). Es lo que
 *  dice el aviso, lo que se escribe y lo que queda: no se vuelve a colocar ninguna. */
export const rutaDetrasDeLaSuya = (suya: readonly ParadaDeLaLista[], temporal: readonly ParadaDeLaLista[]): ParadaDeLaLista[] => [...suya, ...temporal];

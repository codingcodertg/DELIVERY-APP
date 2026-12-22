import type { AntesDe } from "@/lib/inserta-el-par";
import type { ParadaDeLaLista } from "@/lib/lista-unica";
import type { ParadaFisica } from "./paradas-numeradas";

/**
 * Los dos pasos de un relevo en la MISMA ruta: el paso b no se recoge antes de que el paso a llegue a la tienda de relevo
 * (D-994), tenga horas la ruta o no. Al insertar lo cuida `inserta-el-par` (`antesDe`); aquí, las listas que ya vienen armadas:
 * una ruta entera que cambia de chofer y lo que reparte el motor. Todo puro.
 */
export type { AntesDe };
export const SIN_RELEVOS: AntesDe = new Map();

type Lista = readonly ParadaDeLaLista[];
const filaDe = (l: Lista, tipo: "P" | "D", id: string): number => l.findIndex((p) => (p.tipo === "P" ? tipo === "P" && p.ordenes.includes(id) : tipo === "D" && p.orden === id));

/** Los pasos b que en esta lista se recogen antes de que llegue su paso a. */
export const relevosAlReves = (lista: Lista, antesDe: AntesDe): string[] => [...antesDe]
  .filter(([b, a]) => { const p = filaDe(lista, "P", b); return p >= 0 && p < filaDe(lista, "D", a); }).map(([b]) => b);

/** ¿El paso a se descarga y el paso b se carga en UNA parada, y en ese orden? Entonces están bien puestos, y no hay dos horas que
 *  comparar: la medida da una sola, la de la visita. `paradas`: las del día, numeradas; `lista`: las filas en su orden. */
export function relevoEnUnaVisita(paradas: readonly Pick<ParadaFisica, "ordenes" | "ordenesDeEntrega">[], lista: Lista, b: string, a: string): boolean {
  const descarga = filaDe(lista, "D", a), carga = filaDe(lista, "P", b);
  return descarga >= 0 && descarga < carga && paradas.some((p) => !!p.ordenesDeEntrega?.includes(a) && p.ordenes.includes(b) && !p.ordenesDeEntrega.includes(b));
}

const saca = (lista: Lista, id: string): { resto: ParadaDeLaLista[]; suyas: ParadaDeLaLista[] } => {
  const resto: ParadaDeLaLista[] = [], suyas: ParadaDeLaLista[] = [];
  for (const p of lista) {
    if (p.tipo === "D") { (p.orden === id ? suyas : resto).push(p); continue; }
    if (!p.ordenes.includes(id)) { resto.push(p); continue; }
    suyas.push(p.ordenes.length === 1 ? p : { ...p, ordenes: [id] });
    if (p.ordenes.length > 1) resto.push({ ...p, ordenes: p.ordenes.filter((x) => x !== id) });
  }
  return { resto, suyas };
};

/** Una lista ya armada, con los relevos en orden moviendo SOLO lo que llega: el paso b detrás de su a, o el a delante de su b.
 *  Lo que ya estaba en la ruta no se mueve (D-1201). La misma lista si no había nada al revés. */
export function conLosRelevosEnOrden(lista: Lista, llegan: ReadonlySet<string>, antesDe: AntesDe): Lista {
  let l = lista;
  // Con tres pasos, mover uno puede dejar atrás al siguiente: se repasa hasta que no quede nada que mover.
  for (let vuelta = 0; vuelta <= antesDe.size; vuelta++) {
    const b = relevosAlReves(l, antesDe).find((x) => llegan.has(x) || llegan.has(antesDe.get(x)!));
    if (!b) break;
    const a = antesDe.get(b)!, mueve = llegan.has(b) ? b : a;
    const { resto, suyas } = saca(l, mueve);
    const en = mueve === b ? filaDe(resto, "D", a) + 1 : filaDe(resto, "P", b);
    l = [...resto.slice(0, en), ...suyas, ...resto.slice(en)];
  }
  return l;
}

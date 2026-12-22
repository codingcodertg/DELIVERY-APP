import type { MotivoDeNoSoltar, PuestoPorNombre } from "@/lib/arrastre-de-paradas";
import type { ParadaDeLaLista } from "@/lib/lista-unica";
import { mideLaLista, type EntradaDeOptimizar } from "@/lib/optimiza-la-ruta";
import { conLasEsperas, type OrdenPorColocar } from "@/lib/inserta-el-par";
import { colocaEnLaRuta, type Colocacion } from "./coloca-en-la-ruta";
import type { AntesDe } from "./relevo-en-la-ruta";

/**
 * Soltar una parada sobre el NOMBRE de un chofer en «📅 Horario» (D-417). El puesto lo elige la MISMA cuenta que «Asignar» y
 * «📍 Mejor lugar» (`colocaEnLaRuta`: recogida y entrega, sin mover lo que ya estaba, D-1201), y lo que dice la vista previa es
 * lo que se escribe. Antes miraba solo la entrega: una orden que se recoge en otra tienda decía «+0.0 mi». Todo puro.
 */
export interface SoltadaEnElNombre extends PuestoPorNombre { ok: true; colocacion: Colocacion }

/** Una ruta que cambia: como está y como queda. */
interface Cambio { antes: EntradaDeOptimizar; despues: EntradaDeOptimizar }

const mismasFilas = (a: readonly ParadaDeLaLista[], b: readonly ParadaDeLaLista[]): boolean => {
  const texto = (l: readonly ParadaDeLaLista[]) => JSON.stringify(l.map((p) => (p.tipo === "D" ? ["D", p.orden] : ["P", ...p.ordenes])));
  return texto(a) === texto(b);
};

/** Lo que cambian las rutas tocadas: millas, minutos tarde y qué paradas llegan más tarde que antes. */
export function previaDeRutas(cambios: readonly Cambio[]) {
  let centiMillas = 0, tarde = 0;
  const eran = new Map<string, number>(), son = new Map<string, number>();
  for (const c of cambios) {
    const a = mideLaLista(c.antes), d = mideLaLista(c.despues);
    centiMillas += d.centiMillas - a.centiMillas;
    for (const x of a.tarde) { eran.set(x.orden, x.minutos); tarde -= x.minutos; }
    for (const x of d.tarde) { son.set(x.orden, x.minutos); tarde += x.minutos; }
  }
  return { millasExtra: centiMillas / 100, tardeExtraMin: Math.round(tarde), rotas: [...son].filter(([id, m]) => m > (eran.get(id) ?? 0) + 0.5).map(([id]) => id) };
}

export function sueltaEnElNombre(e: {
  movida: string;
  /** La ruta de llegada SIN la orden, y la orden aparte (`paraMeterEnLaRuta`). */
  ruta: EntradaDeOptimizar;
  nueva: OrdenPorColocar;
  /** La entrada de la ruta de llegada con la lista que se le dé (la orden incluida). */
  conLaLista: (lista: readonly ParadaDeLaLista[]) => EntradaDeOptimizar;
  /** Si ya era de esa ruta, su lista de ahora: la previa es contra ella, y si no cambia nada no es un movimiento. */
  listaDeAhora: readonly ParadaDeLaLista[] | null;
  /** La ruta de la que sale, con la orden y sin ella; `null` si es la misma. */
  origen: Cambio | null;
  /** Los relevos del día: el paso b detrás de su paso a. */
  antesDe: AntesDe;
}): SoltadaEnElNombre | { ok: false; motivo: MotivoDeNoSoltar } {
  const colocacion = colocaEnLaRuta({ ruta: e.ruta, nuevas: [e.nueva], antesDe: e.antesDe });
  if (colocacion.alFinal.some((x) => x.claves.includes("sin_punto"))) return { ok: false, motivo: "sin_punto" };
  const lista = colocacion.paradas;
  if (e.listaDeAhora && mismasFilas(e.listaDeAhora, lista)) return { ok: false, motivo: "sin_cambio" };
  const alFinal = colocacion.alFinal[0]?.claves.join(", ");
  const previa = previaDeRutas([{ antes: e.listaDeAhora ? e.conLaLista(e.listaDeAhora) : e.ruta, despues: e.conLaLista(lista) }, ...(e.origen ? [e.origen] : [])]
    .map((c) => ({ antes: conLasEsperas(c.antes, e.antesDe), despues: conLasEsperas(c.despues, e.antesDe) })));
  return { ok: true, colocacion, puesto: lista.filter((p) => p.tipo === "D").findIndex((p) => p.tipo === "D" && p.orden === e.movida), previa: alFinal ? { ...previa, alFinal } : previa };
}

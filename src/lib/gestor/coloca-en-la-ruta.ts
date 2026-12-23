import { deUnaVez, insertaPasoAPaso, type AntesDe, type OrdenPorColocar, type ParColocado, type YaMedido } from "@/lib/inserta-el-par";
import type { ParadaDeLaLista } from "@/lib/lista-unica";
import type { EntradaDeOptimizar } from "@/lib/optimiza-la-ruta";

/**
 * Meter órdenes en una ruta desde el Gestor: «Asignar», «📍 Mejor lugar», el tablero y el coste del recuadro usan ESTA cuenta,
 * así que lo que se promete («+22.0 mi») es lo que la ruta crece y lo que se escribe. Todo puro.
 *
 * Lo que ya estaba no se mueve (D-1201). La que no cabe en ningún puesto sin romper una regla va al final, como siempre, y se
 * dice por qué; las demás se colocan como si ella no estuviera. De un relevo, el paso b siempre detrás de su paso a (`antesDe`).
 */
export interface OrdenAlFinal { id: string; claves: string[] }
export interface Colocacion {
  /** La lista entera, lista para `escrituraDeLaLista`: NO pasa por `listaConEntregasEn`, que pegaría la recogida a su entrega. */
  paradas: ParadaDeLaLista[];
  colocadas: { id: string; r: ParColocado }[];
  alFinal: OrdenAlFinal[];
}

export interface PorColocar { ruta: EntradaDeOptimizar; nuevas: readonly OrdenPorColocar[]; antesDe: AntesDe; yaMedido?: YaMedido }

export const colocaEnLaRuta = (p: PorColocar): Colocacion => deUnaVez(colocaPasoAPaso(p));

/** Cuánto trabaja seguido `colocaPorTramos` antes de soltar la pantalla, en ms. */
const TRAMO_MS = 40;
/**
 * Lo mismo que `colocaEnLaRuta` —mismo resultado, orden por orden—, soltando la pantalla cada poco: con 28 órdenes de golpe la
 * cuenta dura un par de segundos. Mientras tanto la ruta puede cambiar: quien la llama comprueba que sigue igual ANTES de escribir.
 */
export async function colocaPorTramos(p: PorColocar): Promise<Colocacion> {
  const pasos = colocaPasoAPaso(p);
  for (let desde = performance.now(); ; ) {
    const paso = pasos.next();
    if (paso.done) return paso.value;
    if (performance.now() - desde > TRAMO_MS) { await new Promise((r) => setTimeout(r, 0)); desde = performance.now(); }
  }
}

function* colocaPasoAPaso({ ruta, nuevas, antesDe, yaMedido = new Map() }: PorColocar): Generator<void, Colocacion> {
  const alFinal: OrdenAlFinal[] = [];
  let quedan = [...nuevas];
  for (;;) {
    // Cada vuelta repite la de antes hasta donde estaba la que no cupo: con lo ya medido, repetir no cuesta.
    const v = yield* insertaPasoAPaso({ ruta, nuevas: quedan, antesDe, yaMedido });
    const noCabe = v.colocadas.find((c) => !c.r.cabe);
    if (noCabe) {
      const claves = [...new Set(noCabe.r.reglasNuevas.map((x) => x.clave))];
      alFinal.push({ id: noCabe.id, claves: claves.length ? claves : ["sobre_capacidad"] });
      // Si el paso a va al final, lo que le sigue en el relevo también, detrás de él.
      for (let k = alFinal.length - 1; k < alFinal.length; k++) {
        for (const o of quedan) if (antesDe.get(o.id) === alFinal[k].id && !alFinal.some((x) => x.id === o.id)) alFinal.push({ id: o.id, claves: ["tras_su_paso_a"] });
      }
      quedan = quedan.filter((o) => !alFinal.some((x) => x.id === o.id));
      continue;
    }
    for (const s of v.sinColocar) alFinal.push({ id: s.id, claves: [s.motivo === "sin_punto" ? "sin_punto" : s.motivo === "relevo" ? "tras_su_paso_a" : "parada_repetida"] });
    let paradas: ParadaDeLaLista[] = [...v.entrada.paradas];
    for (const x of alFinal) {
      if (v.sinColocar.some((s) => s.id === x.id && s.motivo === "ya_esta")) continue;
      const filas = nuevas.find((o) => o.id === x.id)?.filas.paradas ?? [];
      // Un paso a que no cabe, con su b ya en la ruta: justo delante de b, no al final.
      const b = paradas.findIndex((p) => p.tipo === "P" && p.ordenes.some((id) => antesDe.get(id) === x.id));
      if (b >= 0) x.claves = [...x.claves, "delante_de_su_paso_b"];
      paradas = b < 0 ? [...paradas, ...filas] : [...paradas.slice(0, b), ...filas, ...paradas.slice(b)];
    }
    return { paradas, colocadas: v.colocadas, alFinal };
  }
}

/** Los minutos que crece la jornada COMO LA CUENTA LA TARJETA: manejo y paradas, sin esperas (D-1029). Con las esperas, 60 millas
 *  más podían decir «+0 min» porque el camión ya estaba esperando a que abriera una ventana. */
export const minutosDeTarjeta = (colocadas: readonly { r: ParColocado }[]): number =>
  colocadas.reduce((s, { r }) => s + (r.despues.minutos - r.despues.esperaMin) - (r.antes.minutos - r.antes.esperaMin), 0);

const mi = (n: number) => `${n < 0 ? "−" : "+"}${Math.abs(n).toFixed(1)} mi`;
const min = (n: number) => `${n < 0 ? "−" : "+"}${Math.abs(Math.round(n))} min`;

/** Dónde entró una orden: dónde recoge, qué puesto de entrega, lo que la ruta crece y a quién retrasa. */
export function avisoDelPar(e: {
  id: string; ruta: string; tienda: string | null; r: ParColocado; paradas: readonly ParadaDeLaLista[]; nombre: (id: string) => string;
}): { en: string; es: string } {
  const { id, r, nombre } = e;
  const entregas = e.paradas.flatMap((p) => (p.tipo === "D" ? [p.orden] : []));
  const k = entregas.indexOf(id);
  const antes = k > 0 ? nombre(entregas[k - 1]) : null, sigue = k >= 0 && k < entregas.length - 1 ? nombre(entregas[k + 1]) : null;
  const entreEn = antes && sigue ? `between #${antes} and #${sigue}` : antes ? `after #${antes}` : sigue ? `before #${sigue}` : "alone";
  const entreEs = antes && sigue ? `entre #${antes} y #${sigue}` : antes ? `después de #${antes}` : sigue ? `antes de #${sigue}` : "sola";
  const recogeEn = r.filaRecogida == null ? "already on the truck" : `picks up at ${e.tienda ?? "its store"}${r.enVisitaExistente ? " on a visit it already makes" : ""}`;
  const recogeEs = r.filaRecogida == null ? "ya va en el camión" : `recoge en ${e.tienda ?? "su tienda"}${r.enVisitaExistente ? " en una visita que ya hacía" : ""}`;
  const quien = r.retrasos.slice(0, 3).map((x) => `#${nombre(x.orden)} ${x.despuesMin} min`).join(", ") + (r.retrasos.length > 3 ? "…" : "");
  const tardeEn = r.retrasos.length ? `⚠ late: ${quien}` : "nobody new is late", tardeEs = r.retrasos.length ? `⚠ tarde: ${quien}` : "nadie más llega tarde";
  const sinEn = r.recogidaSinPunto ? " Its pickup has no map pin, so that drive isn't counted." : "", sinEs = r.recogidaSinPunto ? " Su recogida no tiene punto en el mapa: ese viaje no se cuenta." : "";
  return {
    en: `#${nombre(id)} → ${e.ruta}: ${recogeEn}, delivery ${k + 1} of ${entregas.length} (${entreEn}). ${mi(r.millasExtra)}, ${min(minutosDeTarjeta([{ r }]))}, ${tardeEn}. Straight-line estimate.${sinEn}`,
    es: `#${nombre(id)} → ${e.ruta}: ${recogeEs}, entrega ${k + 1} de ${entregas.length} (${entreEs}). ${mi(r.millasExtra)}, ${min(minutosDeTarjeta([{ r }]))}, ${tardeEs}. Estimación en línea recta.${sinEs}`,
  };
}

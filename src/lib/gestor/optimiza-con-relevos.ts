import { violacionesNuevas } from "@/lib/auto-optimiza-la-ruta";
import { conLasEsperas, type AntesDe } from "@/lib/inserta-el-par";
import type { ParadaDeLaLista } from "@/lib/lista-unica";
import { mideLaLista, type EntradaDeOptimizar } from "@/lib/optimiza-la-ruta";
import { entradaEnOrden, noEsPeorSalvoLaTarde, optimizaSinEmpeorar, reglasDeLaEntrada, type ResultadoSinEmpeorar } from "@/lib/optimiza-sin-empeorar";
import { conLosRelevosEnOrden, relevosAlReves } from "./relevo-en-la-ruta";

/**
 * «🧭 Optimizar» una ruta que lleva los dos pasos de un relevo (D-994). El optimizador solo conoce la espera por hora, y la hora a
 * la que llega el paso a cambia con el orden: ponía b delante de a, o anunciaba un retraso que no era. Aquí su orden (y el mismo
 * con b detrás de a) se vuelve a medir con la espera DE VERDAD, y solo se acepta si no pone al revés un relevo que no lo estaba y
 * pasa la MISMA guarda que `optimizaSinEmpeorar` (D-1029). Si ninguno pasa, la ruta se queda como está.
 * `relevosAlReves`: los que siguen al revés en lo que queda, para decirlo. Sin un relevo entero en la ruta, es exactamente
 * `optimizaSinEmpeorar`.
 */
export function optimizaConRelevos(dada: EntradaDeOptimizar, antesDe: AntesDe): ResultadoSinEmpeorar & { relevosAlReves?: string[] } {
  const recoge = new Set(dada.paradas.flatMap((p) => (p.tipo === "P" ? p.ordenes : []))), entrega = new Set(dada.paradas.flatMap((p) => (p.tipo === "D" ? [p.orden] : [])));
  if (![...antesDe].some(([b, a]) => recoge.has(b) && entrega.has(a))) return optimizaSinEmpeorar(dada);

  const mide = (paradas: readonly ParadaDeLaLista[]) => {
    const e = conLasEsperas(entradaEnOrden(dada, paradas), antesDe), violaciones = reglasDeLaEntrada(e);
    return { e, m: mideLaLista(e), violaciones, regresos: violaciones.filter((v) => v.clave === "regreso_a_la_misma_tienda").length };
  };
  const ahora = mide(dada.paradas), alReves = relevosAlReves(dada.paradas, antesDe), r = optimizaSinEmpeorar(ahora.e);
  const pasa = (paradas: readonly ParadaDeLaLista[]) => {
    if (!paradas.every((p) => dada.paradas.includes(p)) || paradas.every((p, i) => p === dada.paradas[i])) return null;
    if (relevosAlReves(paradas, antesDe).some((b) => !alReves.includes(b))) return null;
    const x = mide(paradas);
    return noEsPeorSalvoLaTarde(ahora.m, x.m, ahora.regresos, x.regresos) && !violacionesNuevas(ahora.violaciones, x.violaciones).length ? { paradas: [...paradas], ...x } : null;
  };
  const queda = pasa(conLosRelevosEnOrden(r.paradas, new Set(antesDe.keys()), antesDe)) ?? pasa(r.paradas);
  const fin = queda ?? { ...ahora, paradas: [...dada.paradas] };
  return {
    ...r, paradas: fin.paradas, cambio: !!queda, antes: ahora.m, despues: fin.m, millasAntes: ahora.m.millas, millasDespues: fin.m.millas, excesoAntes: ahora.m.exceso, excesoDespues: fin.m.exceso,
    como: queda ? r.como ?? "arregla" : null, exacta: r.exacta && fin.paradas.every((p, i) => p === r.paradas[i]), reglas: { ...r.reglas, violaciones: fin.violaciones },
    relevosAlReves: relevosAlReves(fin.paradas, antesDe),
  };
}

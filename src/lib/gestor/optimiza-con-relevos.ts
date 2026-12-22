import { violacionesNuevas } from "@/lib/auto-optimiza-la-ruta";
import { conLasEsperas, type AntesDe } from "@/lib/inserta-el-par";
import { mideLaLista, type EntradaDeOptimizar, type MedidaDeLaLista } from "@/lib/optimiza-la-ruta";
import { entradaEnOrden, optimizaSinEmpeorar, reglasDeLaEntrada, type ResultadoSinEmpeorar } from "@/lib/optimiza-sin-empeorar";
import { conLosRelevosEnOrden, relevosAlReves } from "./relevo-en-la-ruta";

const tarde = (m: MedidaDeLaLista) => m.tarde.reduce((s, x) => s + x.minutos, 0);
const jornada = (m: MedidaDeLaLista) => m.minutos - m.esperaMin;
/** Como «nunca peor» (D-1029): ni más millas, ni más jornada, ni más carga de más, ni más retraso que la ruta de ahora. */
const noEsPeor = (antes: MedidaDeLaLista, x: MedidaDeLaLista) => x.centiMillas <= antes.centiMillas && jornada(x) <= jornada(antes) && x.exceso <= antes.exceso + 1e-9 && tarde(x) <= tarde(antes);

/**
 * «🧭 Optimizar» sin poner el paso b de un relevo delante de su paso a (D-994). El optimizador solo conoce la espera por hora y
 * los ponía al revés: aquí se corrige su orden pasando b detrás de a. Si así ya no le gana a la ruta de ahora, no se cambia nada.
 * Sin relevos en la ruta, es exactamente `optimizaSinEmpeorar`.
 */
export function optimizaConRelevos(dada: EntradaDeOptimizar, antesDe: AntesDe): ResultadoSinEmpeorar {
  const e = conLasEsperas(dada, antesDe), r = optimizaSinEmpeorar(e);
  if (!relevosAlReves(r.paradas, antesDe).length) return r;
  const antes = mideLaLista(e), estaba = relevosAlReves(e.paradas, antesDe).length > 0;
  const bien = conLosRelevosEnOrden(r.paradas, new Set(antesDe.keys()), antesDe);
  if (bien.every((p) => e.paradas.includes(p))) {
    const nueva = conLasEsperas(entradaEnOrden(e, bien), antesDe), despues = mideLaLista(nueva), violaciones = reglasDeLaEntrada(nueva);
    if (noEsPeor(antes, despues) && !violacionesNuevas(reglasDeLaEntrada(e), violaciones).length) {
      const cambio = bien.some((p, i) => p !== e.paradas[i]);
      return { ...r, paradas: [...bien], cambio, despues, millasDespues: despues.millas, excesoDespues: despues.exceso, reglas: { ...r.reglas, violaciones } };
    }
  }
  // La ruta ya los traía al revés (puestos a mano): lo que salga no es peor que lo que hay, y la tarjeta lo avisa.
  if (estaba) return r;
  return { ...r, paradas: [...e.paradas], cambio: false, despues: antes, millasDespues: antes.millas, excesoDespues: antes.exceso, reglas: { ...r.reglas, violaciones: reglasDeLaEntrada(e) } };
}

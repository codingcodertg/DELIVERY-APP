import type { ResultadoDeOptimizar } from "@/lib/optimiza-la-ruta";
import { conSigno, horas, jornada } from "@/lib/optimizar-desde-el-gestor";

/**
 * Lo que ganó «🧭 Optimizar», en UNA línea de la tarjeta de esa ruta (D-NEXT). El aviso de siempre se va a los segundos y,
 * con varias rutas, no se sabía de cuál era ni si había cambiado algo. La línea se queda hasta que se cierra o la ruta deja
 * de ser la que salió de ahí (`huella`). No es una vista previa: Optimizar sigue guardando al pulsarlo (D-437).
 */
export interface ResultadoEnLaTarjeta {
  huella: string;
  cambio: boolean;
  /** Las cifras de la tarjeta: millas y jornada, antes → después. */
  texto: { en: string; es: string };
  /** Las paradas tarde, si había o hay. `queda`: aún hay (en rojo). */
  tarde: { en: string; es: string; queda: boolean } | null;
  /** El aviso entero, para quien pase el ratón. */
  detalle: { en: string; es: string };
}

export function resultadoEnLaTarjeta(a: {
  r: Pick<ResultadoDeOptimizar, "cambio" | "antes" | "despues" | "exacta"> & { relevosAlReves?: readonly string[] }; huella: string; porCalles: boolean; detalle: { en: string; es: string };
}): ResultadoEnLaTarjeta {
  const { antes, despues, cambio, exacta } = a.r;
  const recta = a.porCalles ? { en: "", es: "" } : { en: " · straight line", es: " · en línea recta" };
  const mi = (n: number) => n.toFixed(1);
  const cifras = cambio
    ? `${mi(antes.millas)} → ${mi(despues.millas)} mi (${conSigno(despues.millas - antes.millas, 1)}) · ${horas(jornada(antes))} → ${horas(jornada(despues))} (${conSigno(jornada(despues) - jornada(antes), 0)} min)`
    : `${mi(despues.millas)} mi · ${horas(jornada(despues))}`;
  const [nA, nD] = [antes.tarde.length, despues.tarde.length];
  // «En su mejor orden» solo si se probaron todos; en una ruta larga lo honrado es «no se encontró otro mejor».
  const sinCambio = a.r.relevosAlReves?.length ? { en: "Left as it is: relay before its leg A", es: "Se queda como está: relevo antes de su paso a" }
    : exacta ? { en: "Already in its best order", es: "Ya está en su mejor orden" } : { en: "No better order found", es: "No se encontró un orden mejor" };
  return {
    huella: a.huella, cambio, detalle: a.detalle,
    texto: cambio ? { en: cifras + recta.en, es: cifras + recta.es } : { en: `${sinCambio.en} · ${cifras}${recta.en}`, es: `${sinCambio.es} · ${cifras}${recta.es}` },
    tarde: nA === 0 && nD === 0 ? null
      : nA === nD || !cambio ? { en: `${nD} late`, es: `${nD} tarde`, queda: nD > 0 }
      : { en: `${nA} → ${nD} late`, es: `${nA} → ${nD} tarde`, queda: nD > 0 },
  };
}

/** El nombre del movimiento de Optimizar en el historial: con él se sabe si lo de arriba es ESTE cambio y se puede ofrecer deshacerlo. */
export const etiquetaDeOptimizar = (ruta: string) => ({ en: `Optimize ${ruta}`, es: `Optimizar ${ruta}` });
export const deshaceEsteOptimizar = (arriba: { etiqueta: { en: string }; rutas: readonly string[] } | undefined, clave: string, ruta: string): boolean =>
  !!arriba && arriba.rutas.length === 1 && arriba.rutas[0] === clave && arriba.etiqueta.en === etiquetaDeOptimizar(ruta).en;

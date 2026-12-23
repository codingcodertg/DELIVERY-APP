import { costeConCadaChofer, type ChoferCandidato, type OrdenPorColocar, type YaMedido } from "@/lib/inserta-el-par";
import { colocaEnLaRuta, minutosDeTarjeta } from "./coloca-en-la-ruta";
import { notaEnPalabras } from "./reglas-en-palabras";
import type { AntesDe } from "./relevo-en-la-ruta";

/**
 * Lo que costarían las órdenes marcadas con CADA chofer, dicho en su línea de «Elige conductor» (D-395). Solo añade cifras: el
 * orden de los choferes sigue siendo el de siempre (D-395, D-421) y no se señala ni se elige a nadie (D-346).
 */

/** Con más marcadas que esto no se calcula: para repartir muchas está «Asignar a varios choferes». */
export const MAXIMO_PARA_EL_COSTE = 8;

export interface CosteEnPantalla {
  /** Por qué no puede llevarlas; `null` si puede. */
  motivo: Texto | null;
  millas: number;
  /** Como los cuenta la tarjeta: manejo y paradas, sin esperas. */
  minutos: number;
  cargaMax: number;
  capacidad: number | null;
  /** Las paradas que llegarían tarde, o más tarde que ahora (las nuevas incluidas), y el peor retraso. */
  tarde: number;
  peorMin: number;
  sinPunto: boolean;
}
type Texto = { en: string; es: string };

/** El coste con UN chofer: la colocación que se escribiría (`colocaEnLaRuta`), o por qué no se puede. */
export function costeConElChofer(nuevas: readonly OrdenPorColocar[], chofer: ChoferCandidato, antesDe: AntesDe): CosteEnPantalla {
  const no = (motivo: Texto): CosteEnPantalla => ({ motivo, millas: 0, minutos: 0, cargaMax: 0, capacidad: chofer.ruta.capacidad, tarde: 0, peorMin: 0, sinPunto: false });
  const yaMedido: YaMedido = new Map();
  const v = chofer.bloqueada || chofer.leFalta?.length ? null : colocaEnLaRuta({ ruta: chofer.ruta, nuevas, antesDe, yaMedido });
  if (!v || v.alFinal.length || !v.colocadas.length) {
    const clave = v?.alFinal[0]?.claves[0];
    return no(costeConCadaChofer({ nuevas, choferes: [chofer], antesDe, yaMedido })[0].motivo ?? { en: `Can't be placed${clave ? `: ${notaEnPalabras(clave, "en")}` : ""}`, es: `No se puede colocar${clave ? `: ${notaEnPalabras(clave, "es")}` : ""}` });
  }
  const antes = v.colocadas[0].r.antes, ultima = v.colocadas[v.colocadas.length - 1].r;
  const eran = new Map(antes.tarde.map((x) => [x.orden, x.minutos]));
  const peores = ultima.despues.tarde.filter((x) => x.minutos > (eran.get(x.orden) ?? 0));
  return {
    motivo: null, millas: Math.round(ultima.despues.centiMillas - antes.centiMillas) / 100, minutos: minutosDeTarjeta(v.colocadas), cargaMax: ultima.cargaMax, capacidad: chofer.ruta.capacidad,
    tarde: peores.length, peorMin: Math.max(0, ...peores.map((x) => x.minutos)), sinPunto: v.colocadas.some((x) => x.r.recogidaSinPunto),
  };
}

const n1 = (n: number) => String(Math.round(n * 10) / 10);

/** `cifras`: lo que crece y la carga máxima. `aviso`: lo que va en rojo (por qué no puede, o el retraso que causa). */
export function textoDelCoste(c: CosteEnPantalla): { cifras: Texto | null; aviso: Texto | null } {
  if (c.motivo) return { cifras: null, aviso: { en: `✕ ${c.motivo.en}`, es: `✕ ${c.motivo.es}` } };
  const crece = `${c.millas < 0 ? "−" : "+"}${Math.abs(c.millas).toFixed(1)} mi · ${c.minutos < 0 ? "−" : "+"}${Math.abs(Math.round(c.minutos))} min`;
  const carga = `${n1(c.cargaMax)}/${n1(c.capacidad ?? 0)}`;
  return {
    cifras: { en: `${crece} · peak ${carga}${c.sinPunto ? " · pickup not on the map" : ""}`, es: `${crece} · máx. ${carga}${c.sinPunto ? " · recogida sin mapa" : ""}` },
    aviso: !c.tarde ? null : c.tarde === 1 ? { en: `⚠ 1 late (${c.peorMin} min)`, es: `⚠ 1 tarde (${c.peorMin} min)` }
      : { en: `⚠ ${c.tarde} late (worst ${c.peorMin} min)`, es: `⚠ ${c.tarde} tarde (la peor ${c.peorMin} min)` },
  };
}

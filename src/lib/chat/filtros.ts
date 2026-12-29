import { centralWallToUtc } from "@/lib/clockin/tz";
import { shiftDateISO } from "@/lib/utils";
import type { FiltrosDeBusqueda } from "./contrato";

/** Buscar con filtros: de lo que se elige en la pantalla a lo que pide la fuente. Pura, sin React y sin red. */

/** Lo elegido, tal cual lo dan los campos. "" es «sin poner». Las fechas son días (AAAA-MM-DD) de la zona de la empresa. */
export interface FiltrosElegidos { de: string; en: string; desde: string; hasta: string }
export const SIN_FILTROS: FiltrosElegidos = { de: "", en: "", desde: "", hasta: "" };

export const cuantosFiltros = (f: FiltrosElegidos): number => [f.de, f.en, f.desde, f.hasta].filter(Boolean).length;

/** Al teclear el año, el campo va dando 0002, 0020, 0202…: son días de verdad, pero aún no es lo que se quiere buscar. */
const DIA = /^20\d\d-\d\d-\d\d$/;
/** incompleta: aún no es una fecha que se pueda buscar. orden: «hasta» es antes que «desde» (el mismo día sí vale). */
export type FalloDeFechas = "incompleta" | "orden";
export function fallanLasFechas({ desde, hasta }: Pick<FiltrosElegidos, "desde" | "hasta">): FalloDeFechas | null {
  if ([desde, hasta].some((d) => d && !DIA.test(d))) return "incompleta";
  return desde && hasta && hasta < desde ? "orden" : null;
}

/** El instante en que empieza ese día en la zona de la empresa, sea la que sea la del aparato. */
const principioDe = (dia: string): string => centralWallToUtc(dia + "T00:00");

export type SoloFiltros = Pick<FiltrosDeBusqueda, "conversacion_id" | "autor_id" | "desde" | "hasta">;
/**
 * Lo que se pide a la búsqueda con filtros, o null si no hay ninguno puesto: entonces va la búsqueda de siempre. «hasta» es el
 * principio del día SIGUIENTE, que no entra. Antes hay que mirar fallanLasFechas().
 */
export function aFiltros(f: FiltrosElegidos): SoloFiltros | null {
  if (!cuantosFiltros(f)) return null;
  return {
    ...(f.en ? { conversacion_id: f.en } : {}), ...(f.de ? { autor_id: f.de } : {}),
    ...(f.desde ? { desde: principioDe(f.desde) } : {}), ...(f.hasta ? { hasta: principioDe(shiftDateISO(f.hasta, 1)) } : {}),
  };
}

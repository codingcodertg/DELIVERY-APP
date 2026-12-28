import { textoParaBuscar } from "@/lib/busqueda-global-de-ordenes";
import { claveDeRegistro, fraseDe, metaDeRegistros, textoVisible, TOPE_DE_REGISTROS, type Registro } from "@/lib/chat/registros";
import type { OrdenBreve } from "@/lib/chat/registros-fuente";
import type { Traduce } from "@/lib/chat/vista";
import { fmtDateShort, shiftDateISO } from "@/lib/utils";
import type { Leido } from "./vista-de-registros";

/**
 * Las órdenes y rutas elegidas en el cuadro de escribir, sin React ni red: qué entra, con qué nombre se ve, qué ofrece el «+» y
 * qué cuerpo sale. La etiqueta es solo para la tira de quien escribe: con el mensaje viaja el registro y nada más.
 */
export interface RegistroElegido {
  registro: Registro; etiqueta: string;
  /** Volvió de lo guardado, que no lleva nombres: la etiqueta es la neutra hasta que se lea la suya. */
  generica?: true;
}
type Idioma = "en" | "es";

/** Cuántos caben todavía, entre órdenes y rutas. */
export const cupoDe = (elegidos: readonly RegistroElegido[]): number => Math.max(0, TOPE_DE_REGISTROS - elegidos.length);
export const yaEsta = (elegidos: readonly RegistroElegido[], r: Registro): boolean => elegidos.some((x) => claveDeRegistro(x.registro) === claveDeRegistro(r));

/** Los nuevos van detrás; lo repetido y lo que pase del tope no entra. */
export function agrega(elegidos: readonly RegistroElegido[], nuevos: readonly RegistroElegido[]): readonly RegistroElegido[] {
  return nuevos.reduce<readonly RegistroElegido[]>((l, x) => (cupoDe(l) === 0 || yaEsta(l, x.registro) ? l : [...l, x]), elegidos);
}
export const quita = (elegidos: readonly RegistroElegido[], clave: string): readonly RegistroElegido[] => elegidos.filter((x) => claveDeRegistro(x.registro) !== clave);

// ---- Los nombres ----
export function diaEnPalabras(dia: string, hoy: string, t: Traduce, lang: Idioma): string {
  if (dia === hoy) return t("today", "hoy");
  if (dia === shiftDateISO(hoy, 1)) return t("tomorrow", "mañana");
  if (dia === shiftDateISO(hoy, -1)) return t("yesterday", "ayer");
  return fmtDateShort(dia, lang);
}
export const etiquetaDeOrden = (numero: string, t: Traduce): string => t("Order", "Orden") + " " + numero;
export const etiquetaDeRuta = (chofer: string, dia: string, hoy: string, t: Traduce, lang: Idioma): string => [t("Route", "Ruta"), chofer, diaEnPalabras(dia, hoy, t, lang)].join(" · ");
/** Al deshacer, si no se sabe con qué nombre se eligió. */
export const etiquetaGenerica = (r: Registro, hoy: string, t: Traduce, lang: Idioma): string =>
  (r.t === "orden" ? t("Order", "Orden") : t("Route", "Ruta") + " · " + diaEnPalabras(r.dia, hoy, t, lang));

/** La suya, ya leída con la sesión de quien mira. null: aún no llega, falló o no la puede ver. */
export function etiquetaLeida(x: Leido, hoy: string, t: Traduce, lang: Idioma): string | null {
  if (x.es === "orden") return x.vista.ve ? etiquetaDeOrden(x.vista.orden.numero, t) : null;
  return x.es === "ruta" && x.vista.ve ? etiquetaDeRuta(x.vista.resumen.chofer.nombre, x.vista.resumen.dia, hoy, t, lang) : null;
}

// ---- El menú «+» ----
export type ClaveDeEntrada = "archivo" | "camara" | "fotos" | "archivos" | "orden" | "ruta";
export interface Entrada { clave: ClaveDeEntrada; activa: boolean }
/** En el teléfono los archivos son tres entradas (cámara, fotos, archivos): un toque menos que preguntarlo en otro menú. */
export function entradasDelMas({ archivos, telefono, elegidos }: { archivos: boolean; telefono: boolean; elegidos: readonly RegistroElegido[] }): Entrada[] {
  const deArchivos: ClaveDeEntrada[] = !archivos ? [] : telefono ? ["camara", "fotos", "archivos"] : ["archivo"];
  return [...deArchivos.map((clave) => ({ clave, activa: true })), ...(["orden", "ruta"] as const).map((clave) => ({ clave, activa: cupoDe(elegidos) > 0 }))];
}

// ---- Elegir órdenes ----
/** Lo que se le pide a la fuente. "" son las recientes: con menos de tres letras contesta lo mismo, y no se vuelve a leer. */
export const claveDeBusqueda = (texto: string): string => textoParaBuscar(texto.replace(/#/g, " ")) ?? "";
/** Marcar o desmarcar una. Con el cupo lleno solo se desmarca; una que ya va en el mensaje no se marca. */
export function alternaMarca(marcadas: readonly OrdenBreve[], orden: OrdenBreve, elegidos: readonly RegistroElegido[]): readonly OrdenBreve[] {
  if (marcadas.some((x) => x.id === orden.id)) return marcadas.filter((x) => x.id !== orden.id);
  if (marcadas.length >= cupoDe(elegidos) || yaEsta(elegidos, { t: "orden", id: orden.id })) return marcadas;
  return [...marcadas, orden];
}

// ---- Enviar y deshacer ----
/** El cuerpo del mensaje: el texto o, si solo lleva registros, la frase. Un mensaje de solo archivos sigue saliendo sin texto. */
export const cuerpoQueSale = (texto: string, registros: readonly Registro[], lang: Idioma): string => texto.trim() || (registros.length ? fraseDe(registros, lang) : "");

/** Lo que vuelve al cuadro al deshacer: el texto sin la frase, y sus registros detrás de los que ya se estuvieran eligiendo. */
export function loQueVuelve(enviado: { cuerpo: string; registros?: readonly Registro[] }, elegidos: readonly RegistroElegido[], etiquetaDe: (r: Registro) => string) {
  const registros = enviado.registros ?? [];
  return { texto: textoVisible({ cuerpo: enviado.cuerpo, meta: metaDeRegistros(registros) }), registros: agrega(elegidos, registros.map((registro) => ({ registro, etiqueta: etiquetaDe(registro) }))) };
}

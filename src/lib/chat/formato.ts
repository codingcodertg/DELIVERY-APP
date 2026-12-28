import { conFormato } from "./meta";

/**
 * iFloor Chat · el formato del texto de un mensaje (negrita, cursiva, listas, enlaces…). La parte PURA.
 * PROVISIONAL: de momento solo fija los dos nombres que usan las demás piezas. Lo escribe el constructor del formato.
 */

/** El texto sin sus marcas de formato: para donde solo cabe texto llano (el aviso al teléfono, un resultado de búsqueda, una lista). */
export function textoLlano(cuerpo: string): string {
  return cuerpo;
}

/** El de un mensaje: solo se le quitan las marcas si nació con formato (meta.f). Si no, es su texto tal cual. */
export const cuerpoLlano = (m: { cuerpo: string; meta: unknown }): string => (conFormato(m.meta) ? textoLlano(m.cuerpo) : m.cuerpo);

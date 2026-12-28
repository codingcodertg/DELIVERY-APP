import { leeRegistros, metaDeRegistros, type Registro } from "./registros";

/**
 * iFloor Chat · lo que va en `chat_mensajes.meta`, en UN sitio. Puro: lo usan el navegador, la ruta del servidor y el demo.
 *
 * `meta` lo manda el navegador y la base no mira su forma: nada de aquí da permisos ni se cree a ciegas. Cada dato es solo una
 * pista de cómo PINTAR el mensaje, y quien lo lee lo vuelve a validar:
 *  · `registros`: órdenes y rutas compartidas (registros.ts). Solo tipo e ids.
 *  · `f: 1`: el mensaje nació con formato (formato.ts). La llevan todos los que se escriben en el cuadro del chat desde la fase 3.
 *    Sin esa marca el texto se pinta tal cual, con sus asteriscos: así no cambia nada de lo escrito antes, ni lo que publican los
 *    bots. Editar un mensaje no toca `meta`: la marca no se gana ni se pierde.
 *  · `reenviado: { m }`: el id del mensaje del que se copió. Solo el id: de quién era y dónde estaba se lee después, con la sesión
 *    de quien mira. Y ni así se cree: cualquiera puede apuntar a un mensaje ajeno y escribir otra cosa, de modo que el nombre del
 *    autor solo se enseña si quien mira puede leer el original Y su texto es el mismo que el de la copia. Si no, «Reenviado» a secas.
 */
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const objeto = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);

/** Lo que un envío (o un mensaje mío todavía sin confirmar) dice de su `meta`. */
export interface ExtrasDelEnvio { registros?: readonly Registro[]; formato?: boolean; reenviado_de?: string | null }

/** Al ENVIAR. Se arma clave por clave: lo que venga de más no se guarda. */
export function metaDelEnvio(e: ExtrasDelEnvio): Record<string, unknown> {
  return {
    ...metaDeRegistros(e.registros ?? []),
    ...(e.formato ? { f: 1 } : {}),
    ...(e.reenviado_de && UUID.test(e.reenviado_de) ? { reenviado: { m: e.reenviado_de.toLowerCase() } } : {}),
  };
}

/** Al LEER. Nunca lanzan. */
export const conFormato = (meta: unknown): boolean => objeto(meta)?.f === 1;
export function reenviadoDe(meta: unknown): string | null {
  const m = objeto(objeto(meta)?.reenviado)?.m;
  return typeof m === "string" && UUID.test(m) ? m.toLowerCase() : null;
}
/** Lo mismo, leído de un mensaje ya guardado: para volver a mandarlo igual (reintentar, reenviar). */
export const extrasDe = (meta: unknown): Required<Pick<ExtrasDelEnvio, "registros" | "formato" | "reenviado_de">> =>
  ({ registros: leeRegistros(meta), formato: conFormato(meta), reenviado_de: reenviadoDe(meta) });

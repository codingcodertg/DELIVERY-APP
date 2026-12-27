import "server-only";
import { NextResponse } from "next/server";
import type { MotivoDeRevision } from "../archivos";
import { metadatosDeFoto, tipoCuadra } from "../bytes-de-archivo";
import { TAMANO_MAXIMO_DE_ARCHIVO, TIPOS_QUE_SE_VEN } from "../contrato";

/**
 * Lo que comparten las rutas de archivos. El navegador no tiene ningún permiso sobre el almacén: la base decide con la
 * sesión de la persona, y solo entonces el servidor toca el almacén con su llave.
 */

/** Cuánto vale el pase de lectura. Lo justo para empezar a bajar: el siguiente se vuelve a preguntar. */
export const VIDA_DEL_PASE_SEG = 30;

/** <conversacion_id>/<uuid>.<ext>, la misma forma que exige la 443. Así no hay «..» ni carpetas que valgan. */
const RUTA = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[a-z0-9]{1,8}$/;
export const leeRuta = (x: unknown): string | null => (typeof x === "string" && RUTA.test(x) ? x : null);

/** Los bytes contra lo que se dijo de ellos. null: pasan. Una foto de la que no se SABE que va sin metadatos no pasa. */
export function porQueNoPasa(bytes: Uint8Array, tipo: string): MotivoDeRevision | null {
  if (bytes.length < 1 || bytes.length > TAMANO_MAXIMO_DE_ARCHIVO) return "tamano";
  if (!tipoCuadra(tipo, bytes)) return "tipo";
  if (!TIPOS_QUE_SE_VEN.includes(tipo)) return null;
  const m = metadatosDeFoto(bytes, tipo);
  return m.se_sabe && m.hay.length === 0 ? null : "metadatos";
}

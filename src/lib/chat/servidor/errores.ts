import type { CodigoDeError } from "../contrato";

/**
 * De un error de la base a lo que se le dice a la persona. Puro: lo usan las rutas y la fuente del navegador.
 * El texto de la base NUNCA sale de aquí: un error que no se conoce se queda en «sin-conexion», que se puede reintentar.
 */
export interface ErrorTraducido { codigo: CodigoDeError; estado: number; error: string }

export const TEXTO_DEL_ERROR: Record<CodigoDeError, string> = {
  "sin-permiso": "You don't have permission to do that.",
  "falta-aviso": "The chat is being updated. Try again in a few minutes.",
  "no-disponible": "The chat is not available.",
  "no-valido": "That is not valid.",
  "ya-existe": "That name already exists.",
  "muy-seguido": "Too many requests. Wait a moment.",
  "sin-conexion": "Something went wrong. Please try again.",
};

const POR_CODIGO = new Map<string, [CodigoDeError, number]>(Object.entries({
  "42501": ["sin-permiso", 403],
  ENSENANZA: ["sin-permiso", 403],      // el corte del modo enseñanza (los ajustes del chat no se practican)
  "22023": ["no-valido", 400],
  "23514": ["no-valido", 400],
  "22P02": ["no-valido", 400],          // un id que no es un id
  "0A000": ["no-valido", 400],          // archivos, sin la 443 aplicada
  "23505": ["ya-existe", 409],
  "54000": ["muy-seguido", 429],
  "42883": ["no-disponible", 404],      // la 441 no está aplicada
  "42P01": ["no-disponible", 404],
  PGRST202: ["no-disponible", 404],
  PGRST205: ["no-disponible", 404],
}));

export function traduceError(e: { code?: string | null; message?: string | null } | null | undefined): ErrorTraducido {
  // 42501 es «no» por tres motivos distintos, y solo el mensaje de la 441 los separa.
  const dice = (texto: string) => e?.code === "42501" && (e.message ?? "").includes(texto);
  const [codigo, estado]: [CodigoDeError, number] = dice("falta aceptar el aviso") ? ["falta-aviso", 403]
    : dice("no disponible") ? ["no-disponible", 403] // no encendido para esta cuenta, o dentro de «Cambiar usuario»
    : POR_CODIGO.get(e?.code ?? "") ?? ["sin-conexion", 500];
  return { codigo, estado, error: TEXTO_DEL_ERROR[codigo] };
}

type ErrorDelAlmacen = { status?: number | null; statusCode?: string | number | null } | null | undefined;
const estadoDelAlmacen = (e: ErrorDelAlmacen) => Number(e?.statusCode) || e?.status || 0;
/** El objeto no existe. Con la llave de servicio, que lo ve todo, un 404 no puede ser falta de permiso. */
export const noEstaEnElAlmacen = (e: ErrorDelAlmacen): boolean => estadoDelAlmacen(e) === 404;

/**
 * Lo mismo, de un error del ALMACÉN, que no trae código de Postgres sino el estado HTTP (a veces un 400 con el de verdad en
 * «statusCode»). Un archivo que no puedo leer y uno que no existe contestan igual: aquí tampoco se distinguen.
 */
export function codigoDelAlmacen(e: ErrorDelAlmacen): CodigoDeError {
  const estado = estadoDelAlmacen(e);
  if (estado === 401 || estado === 403 || estado === 404) return "sin-permiso";
  if (estado === 429) return "muy-seguido";
  return estado === 400 || estado === 413 || estado === 415 || estado === 422 ? "no-valido" : "sin-conexion";
}

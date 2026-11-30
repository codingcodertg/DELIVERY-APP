// Señales de red y de versión del detector del navegador (2026-11-29). PURO: sin window, sin red, sin base. Lo usa
// cliente.ts y se prueba entero en vitest.
//
// Tres cosas: (1) qué mensajes son cortes de red y no fallas de la app (un `Failed to fetch` al cerrar la pestaña o
// sin conexión no dice nada); (2) cuándo un error de «acción de servidor no encontrada» significa que la pestaña corre
// un despliegue viejo; (3) cómo se rotula una falla con la petición que la causó, sin perder el dato al limpiar.

/** La cabecera que Next pone en la respuesta cuando la acción ya no existe en el servidor (despliegue nuevo). */
export const CABECERA_ACCION_NO_ENCONTRADA = "x-nextjs-action-not-found";

/**
 * Cuánto tiempo cuenta como «justo después de una recarga» o «justo al cerrar la página». Las peticiones que estaban
 * en vuelo cuando la página se recarga fallan con `Failed to fetch` en la página nueva; eso no es una falla.
 */
export const VENTANA_DE_CORTE_MS = 10_000;

/** Los mensajes de un corte de red, del navegador o de Next. Se compara el mensaje ENTERO: «Failed to fetch
 * dynamically imported module» (un bundle que falta) sigue siendo una falla real. */
const RE_CORTE_DE_RED =
  /^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|An unexpected response was received from the server\.?)$/i;

const RE_ACCION_NO_ENCONTRADA = /was not found on the server|failed-to-find-server-action/i;

export function esCorteDeRed(mensaje: string): boolean {
  return RE_CORTE_DE_RED.test(mensaje.trim());
}

export function esAccionNoEncontrada(mensaje: string): boolean {
  return RE_ACCION_NO_ENCONTRADA.test(mensaje);
}

export interface EstadoDePagina {
  /** document.visibilityState === "hidden" */
  oculta: boolean;
  /** navigator.onLine === false */
  sinRed: boolean;
  /** Cuándo empezó la descarga de la página (pagehide), o null si no está saliendo. */
  descargandoDesde: number | null;
  /** Cuándo se recargó la página por una versión nueva (o por la acción perdida), o null. */
  recargaDeVersionEn: number | null;
  ahora: number;
}

/** ¿Es un corte de red que no es una falla de la app? Solo si el mensaje es de corte Y la página está saliendo,
 * sin red, oculta, o acaba de recargarse por una versión nueva. Lo demás se registra. */
export function esRuidoDeRed(mensaje: string, e: EstadoDePagina): boolean {
  if (!esCorteDeRed(mensaje)) return false;
  if (e.oculta || e.sinRed) return true;
  if (e.descargandoDesde !== null && e.ahora >= e.descargandoDesde && e.ahora - e.descargandoDesde < VENTANA_DE_CORTE_MS) {
    return true;
  }
  return e.recargaDeVersionEn !== null && e.ahora >= e.recargaDeVersionEn && e.ahora - e.recargaDeVersionEn < VENTANA_DE_CORTE_MS;
}

/** Una petición reciente: qué acción de servidor (su id, o null si era un fetch normal) y en qué ruta de la página. */
export interface PeticionRastreada {
  accion: string | null;
  ruta: string;
  en: number;
}

/**
 * El rótulo de la petición que falló. El id de una acción de Next son 40 caracteres hexadecimales, y `limpiarTexto`
 * convierte cualquier palabra de 32 o más letras y cifras en «[token]»: por eso el id se corta a 12 ANTES, y así
 * sobrevive y sirve para distinguir acciones en la lista.
 */
export function descripcionDePeticion(p: { accion: string | null; ruta: string }): string {
  return p.accion ? `accion ${p.accion.slice(0, 12)} en ${p.ruta}` : `fetch ${p.ruta}`;
}

/** Pone el rótulo delante del mensaje, en la primera línea (la huella la usa: dos acciones distintas no se agrupan). */
export function conRotulo(mensaje: string, rotulo: string | null): string {
  return rotulo ? `[${rotulo}] ${mensaje}` : mensaje;
}

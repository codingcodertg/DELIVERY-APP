import { motorActual } from "@/components/chat/pantalla/registro";
import { sePierdeAlActualizar } from "@/lib/atras-android/pagina";

const EDITABLE = "input, textarea, select, [contenteditable=true]";

/**
 * ¿Hay algo a medias en esta página? Lo mismo que `safeToReload` (ventanas y `data-unsaved`) y lo que ahí no se ve con la
 * pestaña detrás: el campo donde se quedó el cursor, y lo escrito en cualquier otro. Un campo vacío con el cursor no cuenta si
 * la persona está en otra pestaña: el chat deja siempre el suyo en el cuadro de escribir. Compartir o ver una pantalla, sí.
 * Hace falta `vigila()` en marcha (lo pone `ActualizaConLasDemas`).
 */
export function pestanaOcupada(delante: boolean): boolean {
  if (document.querySelector(".overlay, [data-unsaved]")) return true;
  const el = document.activeElement;
  if (el instanceof HTMLElement && el.matches(EDITABLE) && (delante || !!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : el.textContent)?.trim())) return true;
  const pantalla = motorActual()?.estado();
  if (pantalla?.presento || (pantalla?.miro && pantalla.miro.fase !== "termino" && pantalla.miro.fase !== "fallo")) return true;
  return sePierdeAlActualizar();
}

// Recargar sin quedarse en la página de error del navegador: primero contesta nuestro sitio, y luego se recarga. Un clic basta.
import { safeToReload } from "@/lib/app-update";
import { huellaDeFalla } from "@/lib/fallas/reglas";
import { anotaRecarga, cabeOtraRecarga, leeRecargas, type ClaseDeError } from "./reglas";
import { esperaAlSitio } from "./vigia";

export const CLAVE_DE_RECARGAS = "rdz.recargas-por-falla";

/** La misma falla, recargada o no. Un trozo lleva su fichero en el mensaje: con otra versión publicada es otra falla. */
export function huellaDelError(e: { name?: string; message?: string; stack?: string }): string {
  return huellaDeFalla({ origen: "cliente", ruta: "", mensaje: `${e.name ?? ""} ${e.message ?? ""}`, pila: "" });
}

/** Sin almacén no hay freno, y sin freno no se recarga sola. */
export function cabeRecargar(huella: string, clase: ClaseDeError): boolean {
  try { return cabeOtraRecarga(leeRecargas(sessionStorage.getItem(CLAVE_DE_RECARGAS), Date.now()), huella, clase); } catch { return false; }
}
export const paginaLibre = (): boolean => safeToReload(document);

function recarga(): void {
  // El cronómetro deja grabado su último latido al oírlo (D-195).
  window.dispatchEvent(new Event("rtg:before-reload"));
  window.location.reload();
}

/** La recarga automática de una falla, apuntada en su cuenta. Devuelve false (y no recarga) si no se pudo apuntar. */
export function recargaPorFalla(huella: string): boolean {
  try {
    const ahora = Date.now();
    sessionStorage.setItem(CLAVE_DE_RECARGAS, JSON.stringify(anotaRecarga(leeRecargas(sessionStorage.getItem(CLAVE_DE_RECARGAS), ahora), huella, ahora)));
  } catch { return false; }
  recarga();
  return true;
}

/** La que decide la app (una versión nueva): si mientras se esperaba al sitio alguien se puso a escribir, no se recarga. */
export async function recargaSolaCuandoConteste(): Promise<void> {
  await esperaAlSitio();
  if (paginaLibre()) recarga();
}

let pedida = false;
/** La de los botones. Sin conexión no se va de la página: la franja lo dice y recarga sola en cuanto el sitio contesta. */
export async function recargaCuandoConteste(): Promise<void> {
  if (pedida) return;
  pedida = true;
  await esperaAlSitio(true);
  pedida = false;
  recarga();
}

import { parseWindow } from "@/lib/dispatch";
import type { Delivery } from "@/lib/types";

/**
 * Las paradas que, con las llegadas que midió la ruta, caen después de su ventana. Es la cuenta que hacía la tarjeta para su
 * «⚠»; vive aquí para que el panel «Choferes y rutas» diga el MISMO número. Sin llegada o sin ventana, no se sabe: no cuenta.
 */
export function paradasTarde<T extends Pick<Delivery, "id" | "delivery_windows">>(paradas: readonly T[], llegadas: Readonly<Record<string, string>> | undefined): T[] {
  return paradas.filter((d) => {
    const eta = llegadas?.[d.id];
    const win = parseWindow(d.delivery_windows);
    const etaMin = eta ? parseInt(eta.slice(0, 2), 10) * 60 + parseInt(eta.slice(3, 5), 10) : null;
    return etaMin != null && win != null && etaMin > win[1];
  });
}

/** El número del «⚠ N»: cuántas PARADAS tienen algo, no cuántas clases de aviso hay. Un aviso que no nombra paradas cuenta uno. */
export function cuentaDeAvisos(avisos: readonly { ordenes?: readonly string[] }[]): number {
  const paradas = new Set(avisos.flatMap((a) => a.ordenes ?? []));
  return paradas.size + avisos.filter((a) => !a.ordenes?.length).length;
}

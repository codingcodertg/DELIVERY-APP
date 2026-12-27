import type { FilaDeResumen, FuenteDelChat } from "@/lib/chat/contrato";

/**
 * Quien entró a la empresa después de la 441 no está en el canal general. Antes lo metía la función de aceptar el aviso; ahora
 * se une al abrir el chat, por la misma puerta que «Unirme al canal». Contesta si entró. Si no se puede, el chat sigue igual:
 * el canal está en «Explorar canales».
 */
export async function entraEnElGeneral(fuente: Pick<FuenteDelChat, "canalesPublicos" | "unirse">, filas: readonly Pick<FilaDeResumen, "es_general">[]): Promise<boolean> {
  if (filas.some((f) => f.es_general)) return false;
  try {
    const general = (await fuente.canalesPublicos()).find((c) => c.es_general);
    if (!general) return false;
    await fuente.unirse(general.id);
    return true;
  } catch { return false; }
}

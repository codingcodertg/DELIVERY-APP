import type { FuenteDelChat } from "@/lib/chat/contrato";

/**
 * Los bytes ya bajados, por ruta y solo en memoria: no se baja dos veces lo mismo. Con un tope, para que una tarde de videos
 * no llene el teléfono (se van los que hace más que nadie pide). Un fallo no se guarda: reintentar vuelve a pedir.
 */
export const TOPE_EN_MEMORIA = 120 * 1024 * 1024;

type Baja = Pick<FuenteDelChat, "descargarArchivo">;
export function creaMemoria(tope = TOPE_EN_MEMORIA) {
  const hay = new Map<string, { va: Promise<Blob>; tamano: number }>();
  const recorta = () => {
    let total = 0;
    for (const x of hay.values()) total += x.tamano;
    for (const [ruta, x] of hay) {
      if (total <= tope) return;
      if (x.tamano > 0) { hay.delete(ruta); total -= x.tamano; }
    }
  };
  return (fuente: Baja, ruta: string): Promise<Blob> => {
    const ya = hay.get(ruta);
    if (ya) { hay.delete(ruta); hay.set(ruta, ya); return ya.va; }
    const nuevo = { va: fuente.descargarArchivo(ruta), tamano: 0 };
    hay.set(ruta, nuevo);
    nuevo.va.then((b) => { nuevo.tamano = b.size; if (hay.get(ruta) === nuevo) recorta(); }, () => { if (hay.get(ruta) === nuevo) hay.delete(ruta); });
    return nuevo.va;
  };
}

/** Una memoria por fuente (una por pestaña). */
const porFuente = new WeakMap<Baja, ReturnType<typeof creaMemoria>>();
export function bytesDe(fuente: Baja, ruta: string): Promise<Blob> {
  let m = porFuente.get(fuente);
  if (!m) porFuente.set(fuente, (m = creaMemoria()));
  return m(fuente, ruta);
}

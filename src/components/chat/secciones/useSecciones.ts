import { useCallback, useEffect, useRef, useState } from "react";
import { borraLasDeOtros, escribe, lee, type Almacen, type LoDelAparato } from "@/lib/chat/secciones";

/** El del aparato. null si el navegador no lo deja usar (o no hay navegador): la barra funciona igual, sin recordar. */
const almacen = (): Almacen | null => { try { return window.localStorage; } catch { return null; } };

/**
 * El orden de mis secciones y cuáles están plegadas, en este aparato. La barra se monta de nuevo para cada persona (lleva su id de clave).
 * Con «recuerda» a false (la página de piezas) no se lee, ni se escribe, ni se borra nada del almacén.
 */
export function useSecciones(yo: string, recuerda = true) {
  const [aparato, setAparato] = useState<LoDelAparato>(() => lee(recuerda ? almacen() : null, yo));
  const ultimo = useRef(aparato);
  useEffect(() => { if (recuerda) borraLasDeOtros(almacen(), yo); }, [yo, recuerda]);
  const cambia = useCallback((f: (g: LoDelAparato) => LoDelAparato) => {
    const g = f(ultimo.current);
    if (g === ultimo.current) return;
    ultimo.current = g;
    setAparato(g);
    if (recuerda) escribe(almacen(), yo, g);
  }, [yo, recuerda]);
  return { aparato, cambia };
}

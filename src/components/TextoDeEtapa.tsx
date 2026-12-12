import { IconoDeFotos } from "@/components/IconoDeFotos";
import type { Pastilla } from "@/lib/recibir";

/** El texto de una pastilla de etapa: «⚠» delante si la marcó otra persona que no es el chofer (D-NEXT, `marcado-por`),
 *  y la cámara de D-577. El `title` con quién la marcó lo pone quien pinta la burbuja (`tituloDeEtapa`). */
export function TextoDeEtapa({ p }: { p: Pastilla }) {
  return (
    <>
      {p.marcadoPorOtro && <span data-marcado-por-otro aria-label={p.marcadoPorOtro}>⚠ </span>}
      {p.texto}
      <IconoDeFotos p={p} />
    </>
  );
}

/** El `title` de la burbuja: «Marcado por X, no por el chofer» si aplica; si no, el de siempre. */
export const tituloDeEtapa = (p: Pastilla, deSiempre?: string): string | undefined => p.marcadoPorOtro ?? deSiempre;

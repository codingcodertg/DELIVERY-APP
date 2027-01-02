"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { OpcionDelMenu } from "@/components/MenuDeAcciones";

/**
 * Los botones de la cabecera de la ficha, dentro de «Acciones ▾» (D-NEXT). El dueño, con «Editar cargas», «Transferencia por
 * relevo», «Reprogramar», el del chat y «Cambio / regreso a tienda» recuadrados: «todos esos botones los quiero en un solo
 * botón que es de acciones».
 *
 * Cada pieza sigue decidiendo si su acción sale y qué cuadro abre; solo cambia dónde se pulsa. Dentro de
 * `RegistroDeAcciones` el botón no se pinta: se apunta en el menú. Fuera (una fila de tabla, el Gestor), es el botón de siempre.
 */
const Registro = createContext<((o: OpcionDelMenu) => () => void) | null>(null);
export const RegistroDeAcciones = Registro.Provider;
/** Para quien además del botón pinta algo alrededor: `null` si no hay menú. */
export const EnElMenuDeAcciones = Registro;

/** En qué orden salen, sin importar cuál se apuntó primero. */
const ORDEN = ["reprogramar", "pedir_asignacion", "editar_cargas", "relevo", "cambio_regreso", "hablar"];

export function useAccionesRegistradas(): { acciones: OpcionDelMenu[]; registra: (o: OpcionDelMenu) => () => void } {
  const [acciones, setAcciones] = useState<OpcionDelMenu[]>([]);
  const registra = useCallback((o: OpcionDelMenu) => {
    setAcciones((v) => [...v.filter((x) => x.id !== o.id), o].sort((a, b) => ORDEN.indexOf(a.id) - ORDEN.indexOf(b.id)));
    return () => setAcciones((v) => v.filter((x) => x !== o));
  }, []);
  return { acciones, registra };
}

export function AccionEnElMenu({ id, texto, titulo, alPulsar, children }: {
  id: string; texto: string; titulo?: string; alPulsar: () => void;
  /** El botón de siempre, para cuando no hay menú alrededor. */
  children: ReactNode;
}) {
  const registra = useContext(Registro);
  const pulsa = useRef(alPulsar);
  useEffect(() => { pulsa.current = alPulsar; });
  useEffect(() => registra?.({ id, texto, titulo, alPulsar: () => pulsa.current() }), [registra, id, texto, titulo]);
  return registra ? null : <>{children}</>;
}

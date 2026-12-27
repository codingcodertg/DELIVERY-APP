"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { creaAncla, type Caja } from "./estado/ancla";

const deLaCaja = (ref: React.RefObject<HTMLElement | null>): Caja<HTMLElement> => {
  const el = () => ref.current!;
  return {
    rodado: () => el().scrollTop, rueda: (a) => { el().scrollTop = a; }, alto: () => el().scrollHeight, vista: () => el().clientHeight,
    mensajes: () => el().querySelectorAll<HTMLElement>("[data-mensaje]"),
    sitio: (f) => {
      if (!f.isConnected || !el().contains(f)) return null;
      const r = f.getBoundingClientRect(), desde = r.top - el().getBoundingClientRect().top - el().clientTop + el().scrollTop;
      return { desde, hasta: desde + r.height };
    },
  };
};

/**
 * La vista de una lista de mensajes (la conversación o un hilo): entra en la raya «Nuevos» o al final, y ahí sigue aunque los
 * mensajes crezcan o cambie el alto del cuadro. «contenido» es la única hija de «caja»: de su tamaño se entera sin preguntar.
 */
export function useAncla({ lista, mensajes, pendientes, resalta, editando, alMirar }: {
  /** ¿Ya hay mensajes que colocar? */
  lista: boolean;
  mensajes: readonly { id: string }[]; pendientes: readonly { id: string }[];
  /** Un mensaje que llevar a la vista. */
  resalta: string | null;
  /** El mensaje de la lista que se está editando: al abrirse, a la vista. */
  editando: string | null;
  /** Se entera de si el final está a la vista. */
  alMirar: (abajo: boolean) => void;
}) {
  const caja = useRef<HTMLDivElement>(null), contenido = useRef<HTMLDivElement>(null);
  const [ancla] = useState(() => creaAncla(deLaCaja(caja)));
  const previo = useRef<{ ultimo: string | undefined; pendientes: number } | null>(null);
  const [abajo, setAbajo] = useState(true);
  // Al desmontar, React quita la ref antes de limpiar los efectos: lo que llegue en medio (tamaño, rodar) no hace nada.
  const dice = useCallback(() => { if (!caja.current) return; setAbajo(ancla.abajo()); alMirar(ancla.abajo()); }, [ancla, alMirar]);

  // Al llegar algo al final: sigue el final si ya se veía, o si lo escribí yo. Lo demás (anteriores, cambios) no mueve nada.
  useLayoutEffect(() => {
    const el = caja.current;
    if (!el || !lista) return;
    const antes = previo.current, ultimo = mensajes.at(-1)?.id;
    const marca = antes ? null : el.querySelector<HTMLElement>("[data-nuevos]");
    if (marca) ancla.enLaRaya(marca);
    else if (!antes || pendientes.length > antes.pendientes || (ultimo !== antes.ultimo && ancla.abajo())) ancla.alFinal();
    else ancla.coloca();
    previo.current = { ultimo, pendientes: pendientes.length };
    dice();
  }, [ancla, lista, mensajes, pendientes, dice]);
  useEffect(() => () => alMirar(false), [alMirar]);
  // Reacciones, pies de hilo, fotos, el teclado, el cuadro que crece: se recoloca antes de que se pinte.
  useEffect(() => {
    if (!caja.current || !contenido.current || typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(() => { if (!caja.current) return; ancla.coloca(); if (previo.current) dice(); });
    o.observe(caja.current); o.observe(contenido.current);
    return () => o.disconnect();
  }, [ancla, dice]);
  useEffect(() => {
    const el = resalta && lista ? caja.current?.querySelector<HTMLElement>(`[data-mensaje="${CSS.escape(resalta)}"]`) : null;
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    ancla.aqui();
    dice();
  }, [ancla, resalta, lista, dice]);
  // Al crecer el mensaje en su edición, la vista pegada al final lo empujaría fuera por arriba.
  useEffect(() => {
    const el = editando ? caja.current?.querySelector<HTMLElement>(".editando") : null;
    if (!el) return;
    el.scrollIntoView({ block: "nearest" });
    ancla.aqui();
    dice();
  }, [ancla, editando, dice]);

  return {
    caja, contenido, abajo,
    alRodar: useCallback(() => { if (!caja.current) return; ancla.alRodar(); if (previo.current) dice(); }, [ancla, dice]),
    alFinal: useCallback(() => { if (!caja.current) return; ancla.alFinal(); dice(); }, [ancla, dice]),
  };
}

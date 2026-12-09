"use client";
/**
 * Título de tarjeta que la pliega y despliega (junta con el dueño, 2026-11-20: «if possible, make everything
 * collapsible»). Va en lugar del <h2> de una `.card`: al tocarlo, la tarjeta esconde todo menos el título.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePrefs } from "@/lib/prefs";

/** `plegadaAlInicio`: la tarjeta empieza cerrada (junta 2026-12-08, «demasiados datos»: lo secundario, plegado). */
export function TituloPlegable({ children, plegadaAlInicio = false }: { children: ReactNode; plegadaAlInicio?: boolean }) {
  const { t } = usePrefs();
  const ref = useRef<HTMLHeadingElement>(null);
  const [plegada, setPlegada] = useState(plegadaAlInicio);
  useEffect(() => {
    if (plegadaAlInicio) ref.current?.closest(".card")?.classList.add("tarjeta-plegada");
  }, [plegadaAlInicio]);
  const cambiar = () => {
    const n = !plegada;
    setPlegada(n);
    ref.current?.closest(".card")?.classList.toggle("tarjeta-plegada", n);
  };
  return (
    <h2 ref={ref} className="titulo-plegable">
      <button type="button" className="titulo-plegable-boton" onClick={cambiar} aria-expanded={!plegada}
        title={plegada ? t("Show", "Mostrar") : t("Hide", "Ocultar")} data-plegable={plegada ? "plegada" : "abierta"}>
        <span>{children}</span>
        <span aria-hidden className="titulo-plegable-flecha">{plegada ? "▸" : "▾"}</span>
      </button>
    </h2>
  );
}

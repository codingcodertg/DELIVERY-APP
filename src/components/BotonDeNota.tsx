"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { posicionDelMenu, useCierraAlSalir } from "@/lib/menu-desplegable";

/** Las notas de una orden de la fila. */
export type NotasDeUnaOrden = { id: string; rotulo: string; notas: readonly string[]; abrir?: (e: MouseEvent) => void };

const ANCHO = 300;

/**
 * El botón de nota junto al número de la parada, en el Gestor de rutas (el dueño, 2027-01-01: «quiero que sea un botón para ver
 * la nota»). Al pulsarlo sale la nota ahí mismo, sin irse de la ruta; desde la tarjeta se puede abrir la orden.
 */
export function BotonDeNota({ ordenes, t }: { ordenes: readonly NotasDeUnaOrden[]; t: (en: string, es: string) => string }) {
  const [abierto, setAbierto] = useState(false);
  const [estilo, setEstilo] = useState<CSSProperties>({});
  const boton = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const cerrar = () => {
    if (panel.current?.contains(document.activeElement)) boton.current?.focus();
    setAbierto(false);
  };
  useCierraAlSalir(abierto, cerrar, () => [boton.current, panel.current]);

  // Va fijo a la ventana: si la página se desplaza, se cierra en vez de quedar lejos de su parada.
  useEffect(() => {
    if (!abierto) return;
    panel.current?.focus({ preventScroll: true });
    const alMoverse = (ev: Event) => { if (!(ev.target instanceof Node && panel.current?.contains(ev.target))) setAbierto(false); };
    window.addEventListener("resize", alMoverse);
    document.addEventListener("scroll", alMoverse, true);
    return () => { window.removeEventListener("resize", alMoverse); document.removeEventListener("scroll", alMoverse, true); };
  }, [abierto]);

  const pulsa = () => {
    if (abierto) { cerrar(); return; }
    const r = boton.current!.getBoundingClientRect();
    const ancho = Math.min(ANCHO, window.innerWidth - 16);
    const pos = posicionDelMenu({ top: r.top, bottom: r.bottom, right: r.left + ancho }, { ancho: window.innerWidth, alto: window.innerHeight }, { ancho, alto: 260 });
    setEstilo({ ...pos, width: ancho, maxHeight: Math.max(120, (pos.top === "auto" ? r.top : window.innerHeight - r.bottom) - 14) });
    setAbierto(true);
  };

  if (ordenes.length === 0) return null;
  const rotulo = t("See note", "Ver nota");
  return (
    // Lo que se pulsa aquí no es la fila: ni la selecciona ni la arrastra. El panel va en un portal, pero sus eventos suben igual.
    <span className="boton-de-nota-caja" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
      <button ref={boton} type="button" className="boton-de-nota" data-nota={ordenes.map((o) => o.id).join(",")} title={rotulo} aria-label={rotulo}
        aria-haspopup="dialog" aria-expanded={abierto} aria-controls={abierto ? id : undefined} onClick={pulsa}>
        <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden="true">
          <path d="M2.5 2h11v7.5L9.5 14h-7z" fill="#fff" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
          <path d="M13.5 9.5h-4V14M5 5.2h6M5 7.7h4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {abierto && createPortal(
        <div ref={panel} id={id} role="dialog" aria-label={t("Notes", "Notas")} tabIndex={-1} className="panel-de-nota" style={estilo}>
          {ordenes.map((o) => (
            <section key={o.id}>
              <div className="panel-de-nota-cabeza">
                <b>{o.rotulo}</b>
                {o.abrir && <button type="button" className="btn btn-ghost btn-sm" onClick={(e) => { setAbierto(false); o.abrir?.(e); }}>{t("Open order", "Abrir orden")}</button>}
              </div>
              {o.notas.map((n, i) => <p key={i}>{n}</p>)}
            </section>
          ))}
        </div>,
        document.body,
      )}
    </span>
  );
}

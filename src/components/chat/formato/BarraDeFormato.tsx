"use client";

import "./formato.css";
import { useId, useMemo, useRef, useState } from "react";
import { marcasEn, type Marca } from "@/lib/chat/formato";
import { usePrefs } from "@/lib/prefs";
import { ATAJOS, type EstadoDeCampo } from "../estado/campo";

/** Trazo propio, como los de Comunes.tsx: heredan el color del texto. */
const TRAZOS: Record<Marca, string> = {
  negrita: "M7 5h6a3.500 3.500 0 0 1 0 7H7zM7 12h7a3.500 3.500 0 0 1 0 7H7z",
  cursiva: "M10 5h8M6 19h8M14 5l-4 14",
  tachado: "M4 12h16M16 7.500C15.500 6 14 5 12 5 9.500 5 8 6.300 8 8c0 1.700 1.200 2.700 3 3.500M8 16c.5 2 2 3 4 3 2.500 0 4-1.300 4-3.200",
  codigo: "M8 7l-5 5 5 5M16 7l5 5-5 5M13.500 5l-3 14",
  enlace: "M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1.200 1.200M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1.200-1.200",
  lista: "M9 6h11M9 12h11M9 18h11M4.500 6h.01M4.500 12h.01M4.500 18h.01",
  numerada: "M10 6h10M10 12h10M10 18h10M4 5l1.500-1v5M3.800 14h2.700l-2.700 4h2.900",
  cita: "M5 5v14M10 8h9M10 12h9M10 16h6",
};
const EN_ORDEN = ["negrita", "cursiva", "tachado", "codigo", "enlace", "lista", "numerada", "cita"] as const;

/**
 * Los botones del formato, en su renglón encima del campo. En el teléfono salen con «Aa»: mientras no se piden, no ocupan. Con el
 * teclado es una sola parada de Tab, y con las flechas se va de un botón a otro.
 */
export function BarraDeFormato({ estado, telefono, onMarca }: { estado: EstadoDeCampo; telefono: boolean; onMarca: (m: Marca) => void }) {
  const { t } = usePrefs();
  const [abierta, setAbierta] = useState(false);
  const id = useId();
  return (
    <>
      {telefono && (
        <button type="button" className="chat-fmt-aa" aria-label={t("Text format", "Formato del texto")} title={t("Text format", "Formato del texto")} aria-expanded={abierta} aria-controls={abierta ? id : undefined}
          onMouseDown={(e) => e.preventDefault() /* que no se cierre el teclado */} onClick={() => setAbierta((x) => !x)}>Aa</button>
      )}
      {(!telefono || abierta) && <Botones id={id} estado={estado} onMarca={onMarca} />}
    </>
  );
}

function Botones({ id, estado, onMarca }: { id: string; estado: EstadoDeCampo; onMarca: (m: Marca) => void }) {
  const { t } = usePrefs();
  const caja = useRef<HTMLDivElement>(null);
  const [foco, setFoco] = useState(0);
  const { texto, cursor, hasta = cursor, elegidas } = estado;
  const puestas = useMemo(() => marcasEn(texto, { desde: cursor, hasta }, elegidas), [texto, cursor, hasta, elegidas]);
  const nombres: Record<Marca, string> = {
    negrita: t("Bold", "Negrita"), cursiva: t("Italic", "Cursiva"), tachado: t("Strikethrough", "Tachado"), codigo: t("Code", "Código"), enlace: t("Link", "Enlace"),
    lista: t("Bulleted list", "Lista con viñetas"), numerada: t("Numbered list", "Lista numerada"), cita: t("Quote", "Cita"),
  };
  const tecla = (e: React.KeyboardEvent) => {
    const paso = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!paso) return;
    e.preventDefault();
    const i = (foco + paso + EN_ORDEN.length) % EN_ORDEN.length;
    setFoco(i);
    caja.current?.querySelectorAll("button")[i]?.focus();
  };
  return (
    <div ref={caja} id={id} className="chat-fmt-barra" role="toolbar" aria-label={t("Text format", "Formato del texto")} onKeyDown={tecla}>
      {EN_ORDEN.map((m, i) => (
        <button key={m} type="button" tabIndex={i === foco ? 0 : -1} data-marca={m} aria-label={nombres[m]} aria-pressed={puestas.includes(m)} onFocus={() => setFoco(i)}
          title={nombres[m] + " (Ctrl+" + (ATAJOS[m].mayus ? t("Shift", "Mayús") + "+" : "") + ATAJOS[m].tecla + ")"}
          onMouseDown={(e) => e.preventDefault() /* el campo no pierde el foco ni lo seleccionado */} onClick={() => onMarca(m)}>
          <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false"><path d={TRAZOS[m]} /></svg>
        </button>
      ))}
    </div>
  );
}

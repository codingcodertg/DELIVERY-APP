"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { LARGO_MAXIMO_DE_MENSAJE, type Persona } from "@/lib/chat/contrato";
import { detalleDePersona, filtraPersonas, mencionEnCurso, mencionesDelTexto, ponMencion } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { Foto, Icono, useEntorno } from "./Comunes";

export type Elegida = { id: string; nombre: string };
export interface Borrador { texto: string; elegidas: Elegida[] }

/** Los caracteres que cuenta la base: sin blancos alrededor, y un emoji es uno. */
export const largoDe = (s: string): number => (s.length > LARGO_MAXIMO_DE_MENSAJE ? [...s.trim()].length : s.trim().length);

/**
 * El campo de texto con @: lo usan el cuadro de escribir y la edición de un mensaje. La lista de personas se maneja sin
 * soltar el campo (flechas, Enter o Tab eligen, Esc la cierra).
 */
export function CampoConMenciones({ borrador, onCambia, candidatos, onIntro, onEsc, etiqueta, enfoca = false }: {
  borrador: Borrador; onCambia: (b: Borrador) => void; candidatos: readonly Persona[];
  onIntro: () => void; onEsc?: () => void; etiqueta: string; enfoca?: boolean;
}) {
  const { t } = usePrefs();
  const { yo, telefono } = useEntorno();
  const campo = useRef<HTMLTextAreaElement>(null);
  const [cursor, setCursor] = useState(borrador.texto.length);
  const [i, setI] = useState(0);
  const [cerrada, setCerrada] = useState<number | null>(null);
  const ponCursor = useRef<number | null>(null);
  const id = useId();

  const curso = mencionEnCurso(borrador.texto, cursor);
  const gente = curso && curso.desde !== cerrada ? filtraPersonas(curso.consulta, candidatos, { yo, tope: 6 }) : [];
  const abierta = gente.length > 0;
  const cual = Math.min(i, gente.length - 1);

  useEffect(() => {
    const el = campo.current;
    if (!enfoca || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [enfoca]);
  // Crece con el texto (hasta el tope de la hoja de estilos) y deja el cursor detrás de la mención recién puesta.
  useLayoutEffect(() => {
    const el = campo.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
    if (ponCursor.current !== null) { el.setSelectionRange(ponCursor.current, ponCursor.current); ponCursor.current = null; }
  }, [borrador.texto]);

  const elige = (p: Persona) => {
    if (!curso) return;
    const r = ponMencion(borrador.texto, curso.desde, cursor, p.full_name);
    ponCursor.current = r.cursor;
    setCursor(r.cursor); setI(0);
    onCambia({ texto: r.texto, elegidas: [...borrador.elegidas, { id: p.id, nombre: p.full_name }] });
    campo.current?.focus();
  };
  const tecla = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;   // escribiendo un acento o con teclado de otro alfabeto
    if (abierta && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setI((cual + (e.key === "ArrowDown" ? 1 : -1) + gente.length) % gente.length);
    } else if (abierta && (e.key === "Enter" || e.key === "Tab")) {
      e.preventDefault(); elige(gente[cual]);
    } else if (abierta && e.key === "Escape") {
      e.preventDefault(); e.stopPropagation(); setCerrada(curso!.desde);
    } else if (e.key === "Escape" && onEsc) {
      e.preventDefault(); e.stopPropagation(); onEsc();
    } else if (e.key === "Enter" && !e.shiftKey && !telefono) {   // en el teléfono, Enter es un renglón nuevo y se envía con el botón
      e.preventDefault(); onIntro();
    }
  };
  return (
    <div className="chat-campo">
      {abierta && (
        <ul className="chat-campo-lista" id={id} role="listbox" aria-label={t("People to mention", "Personas para mencionar")}>
          {gente.map((p, n) => (
            <li key={p.id} id={id + n} role="option" aria-selected={n === cual} onMouseDown={(e) => e.preventDefault()} onClick={() => elige(p)}>
              <Foto nombre={p.full_name} url={p.avatar_url} clase="chica" /><span className="chat-campo-nombre">{p.full_name}</span><small>{detalleDePersona(p)}</small>
            </li>
          ))}
        </ul>
      )}
      <textarea ref={campo} rows={1} value={borrador.texto} aria-label={etiqueta} placeholder={etiqueta} role="combobox" aria-autocomplete="list"
        aria-expanded={abierta} aria-controls={abierta ? id : undefined} aria-activedescendant={abierta ? id + cual : undefined}
        enterKeyHint={telefono ? "enter" : "send"}
        onChange={(e) => { setCursor(e.target.selectionStart); setI(0); setCerrada(null); onCambia({ ...borrador, texto: e.target.value }); }}
        onSelect={(e) => setCursor(e.currentTarget.selectionStart)} onKeyDown={tecla} />
    </div>
  );
}

/** El cuadro de escribir de una conversación. Lo que se queda a medias lo guarda quien lo monta (`onCambia`). */
export function CuadroDeEscribir({ inicial, onCambia, candidatos, nombre, onEnviar }: {
  inicial: Borrador; onCambia: (b: Borrador) => void; candidatos: readonly Persona[]; nombre: string;
  onEnviar: (texto: string, menciones: string[]) => void;
}) {
  const { t } = usePrefs();
  const { telefono } = useEntorno();
  const [borrador, setBorrador] = useState(inicial);
  const cambia = (b: Borrador) => { setBorrador(b); onCambia(b); };
  const largo = largoDe(borrador.texto);
  const sobra = largo - LARGO_MAXIMO_DE_MENSAJE;
  const puede = largo > 0 && sobra <= 0;
  const envia = () => {
    if (!puede) return;
    onEnviar(borrador.texto.trim(), mencionesDelTexto(borrador.texto, borrador.elegidas));
    cambia({ texto: "", elegidas: [] });
  };
  return (
    <form className="chat-cuadro" data-unsaved={largo > 0 ? "" : undefined} onSubmit={(e) => { e.preventDefault(); envia(); }}>
      <div className="chat-cuadro-caja">
        <CampoConMenciones borrador={borrador} onCambia={cambia} candidatos={candidatos} onIntro={envia} enfoca={!telefono}
          etiqueta={t(`Message to ${nombre}`, `Mensaje para ${nombre}`)} />
        <button type="submit" className="chat-enviar" disabled={!puede} aria-label={t("Send", "Enviar")} title={t("Send", "Enviar")}
          onMouseDown={(e) => e.preventDefault() /* el campo no pierde el foco: en el teléfono no se cierra el teclado */}><Icono de="enviar" /></button>
      </div>
      {sobra > 0 && <p className="chat-fallo" role="alert">{t(`Too long: remove ${sobra} characters.`, `Demasiado largo: quita ${sobra} caracteres.`)}</p>}
    </form>
  );
}

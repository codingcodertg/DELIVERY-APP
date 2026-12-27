"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { LARGO_MAXIMO_DE_MENSAJE, type AdjuntoPorEnviar, type Persona } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { detalleDePersona, filtraPersonas, mencionEnCurso, mencionesDelTexto, ponMencion } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { Foto, Icono, useCapacidades, useEntorno, useTextoDeError } from "./Comunes";
import { HUECOS, type ArchivoPorEnviar, type CambiaArchivos } from "./HuecosDeLaParte2";

export type Elegida = { id: string; nombre: string };
export interface Borrador { texto: string; elegidas: Elegida[]; archivos?: readonly ArchivoPorEnviar[] }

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

/** Lo que sale del cuadro al enviar. */
export interface Escrito { texto: string; menciones: string[]; adjuntos: AdjuntoPorEnviar[]; tambien: boolean }

/** El cuadro de escribir de una conversación o de un hilo. Lo que se queda a medias lo guarda quien lo monta (`onCambia`). */
export function CuadroDeEscribir({ c, inicial, onCambia, candidatos, etiqueta, casilla, onEnviar }: {
  c: string; inicial: Borrador; onCambia: (b: Borrador) => void; candidatos: readonly Persona[]; etiqueta: string;
  /** El texto de una casilla bajo el campo (en un hilo, «Enviar también al canal»). Sin él, no hay casilla. */
  casilla?: string;
  onEnviar: (e: Escrito) => void;
}) {
  const { t } = usePrefs();
  const { telefono } = useEntorno();
  const hay = useCapacidades();
  // El borrador guarda también lo que subía o falló al irse a otra conversación: al volver, el botón de adjuntar sigue subiendo.
  const [borrador, setBorrador] = useState<Borrador>(inicial);
  const [tambien, setTambien] = useState(false);
  const ultimo = useRef(borrador);
  const cambia = (b: Borrador) => { ultimo.current = b; setBorrador(b); onCambia(b); };
  const cambiaArchivos: CambiaArchivos = (f) => cambia({ ...ultimo.current, archivos: f(ultimo.current.archivos ?? []) });
  const archivos = borrador.archivos ?? [];
  const largo = largoDe(borrador.texto);
  const sobra = largo - LARGO_MAXIMO_DE_MENSAJE;
  const puede = (largo > 0 || archivos.length > 0) && sobra <= 0 && archivos.every((x) => x.estado === "listo");
  const envia = () => {
    if (!puede) return;
    onEnviar({
      texto: borrador.texto.trim(), menciones: mencionesDelTexto(borrador.texto, borrador.elegidas),
      adjuntos: archivos.flatMap((x) => x.subido ?? []), tambien: !!casilla && tambien,
    });
    cambia({ texto: "", elegidas: [] });
    setTambien(false);
  };
  const { BotonDeAdjuntar, TiraDeArchivos } = HUECOS;
  return (
    <form className="chat-cuadro" data-unsaved={largo > 0 || archivos.length > 0 ? "" : undefined} onSubmit={(e) => { e.preventDefault(); envia(); }}>
      <div className="chat-cuadro-caja">
        {hay.archivos && archivos.length > 0 && <div className="chat-cuadro-tira"><TiraDeArchivos hay={hay.archivos} archivos={archivos} onCambia={cambiaArchivos} /></div>}
        {hay.archivos && <BotonDeAdjuntar hay={hay.archivos} conversacionId={c} archivos={archivos} onCambia={cambiaArchivos} fuente={fuenteDelChat()} />}
        <CampoConMenciones borrador={borrador} onCambia={(b) => cambia({ ...b, archivos: ultimo.current.archivos })} candidatos={candidatos} onIntro={envia} enfoca={!telefono} etiqueta={etiqueta} />
        <button type="submit" className="chat-enviar" disabled={!puede} aria-label={t("Send", "Enviar")} title={t("Send", "Enviar")}
          onMouseDown={(e) => e.preventDefault() /* el campo no pierde el foco: en el teléfono no se cierra el teclado */}><Icono de="enviar" /></button>
      </div>
      {casilla && <label className="chat-casilla chat-cuadro-casilla"><input type="checkbox" checked={tambien} onChange={(e) => setTambien(e.target.checked)} /><span>{casilla}</span></label>}
      {sobra > 0 && <p className="chat-fallo" role="alert">{t(`Too long: remove ${sobra} characters.`, `Demasiado largo: quita ${sobra} caracteres.`)}</p>}
    </form>
  );
}

/**
 * «Mensaje enviado · Deshacer»: borra lo último que se envió y, si el cuadro está vacío, le devuelve el texto. `vuelta` es
 * la llave del cuadro: al devolverle el texto se monta otra vez con él.
 */
export function useDeshacer(borrador: () => Borrador, onBorrador: (b: Borrador) => void) {
  const { t } = usePrefs();
  const { chat, nombreDe, avisa } = useEntorno();
  const { textoDe } = useTextoDeError();
  const [vuelta, setVuelta] = useState(0);
  const { reciente, hace } = chat;
  const deshace = async () => {
    if (!reciente) return;
    hace.olvidaReciente();
    try {
      await hace.borrar(reciente.c, reciente.id);
      if (!borrador().texto) { onBorrador({ ...borrador(), texto: reciente.cuerpo, elegidas: reciente.menciones.map((id) => ({ id, nombre: nombreDe(id) })) }); setVuelta((n) => n + 1); }
    } catch (e) { avisa(textoDe(e)); }
  };
  const aviso = <p className="chat-reciente" role="status">{t("Message sent", "Mensaje enviado")} · <button type="button" className="chat-enlace" onClick={() => void deshace()}>{t("Undo", "Deshacer")}</button></p>;
  return { vuelta, aviso };
}

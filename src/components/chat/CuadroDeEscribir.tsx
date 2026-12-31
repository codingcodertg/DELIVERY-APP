"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { LARGO_MAXIMO_DE_MENSAJE, type AdjuntoPorEnviar, type Persona } from "@/lib/chat/contrato";
import { leePregunta, sugerencias } from "@/lib/chat/preguntas";
import { leeConsulta } from "@/lib/chat/reportes";
import { claveDeRegistro, fraseDe, type Registro } from "@/lib/chat/registros";
import { detalleDePersona, mencionesDelTexto } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { todayISO } from "@/lib/utils";
import { Foto, Icono, useCapacidades, useEntorno, useTextoDeError } from "./Comunes";
import { alElegir, alEscribir, alFormatear, alMoverCursor, alTeclear, alTerminarDeComponer, listaDe, type Contexto, type Elegida, type EstadoDeCampo } from "./estado/campo";
import { BarraDeFormato } from "./formato/BarraDeFormato";
import { HUECOS, type ArchivoPorEnviar, type CambiaArchivos } from "./HuecosDeLaParte2";
import { RespuestaDeIFloor, type PreguntaHecha } from "./preguntas/RespuestaDeIFloor";
import { agrega, cuerpoQueSale, etiquetaGenerica, loQueVuelve, quita, type RegistroElegido } from "./registros/elegidos";
import { ElegirOrden } from "./registros/ElegirOrden";
import { ElegirRuta } from "./registros/ElegirRuta";
import { MasDelCuadro } from "./registros/MasDelCuadro";
import { TiraDeRegistros } from "./registros/TiraDeRegistros";
import { RespuestaDeReportes, type ConsultaHecha } from "./reportes/RespuestaDeReportes";
import { useReportes } from "./reportes/useReportes";

export type { Elegida };
export interface Borrador { texto: string; elegidas: Elegida[]; archivos?: readonly ArchivoPorEnviar[]; registros?: readonly RegistroElegido[] }

/** Los caracteres que cuenta la base: sin blancos alrededor, y un emoji es uno. */
export const largoDe = (s: string): number => (s.length > LARGO_MAXIMO_DE_MENSAJE ? [...s.trim()].length : s.trim().length);

/**
 * El campo de texto con @: lo usan el cuadro de escribir y la edición de un mensaje. La lista de personas se maneja sin
 * soltar el campo (flechas, Enter o Tab eligen, Esc la cierra).
 */
export function CampoConMenciones({ borrador, onCambia, candidatos, onIntro, onEsc, onEditarUltimo, etiqueta, enfoca = false, formato = true }: {
  borrador: Borrador; onCambia: (b: Borrador) => void; candidatos: readonly Persona[];
  onIntro: () => void; onEsc?: () => void; etiqueta: string;
  /** Flecha arriba con el campo vacío. Sin él, la flecha no hace nada especial. */
  onEditarUltimo?: () => void;
  /** Toma el foco al montarse y, si pasa a true después, cuando el foco se quedó en el aire. */
  enfoca?: boolean;
  /** El mensaje lleva formato (conFormato): salen la barra y sus atajos. Todo lo que se escribe nuevo lo lleva; al editar uno de antes, no. */
  formato?: boolean;
}) {
  const { t } = usePrefs();
  const { yo, telefono } = useEntorno();
  const campo = useRef<HTMLTextAreaElement>(null);
  const [suyo, setSuyo] = useState<Pick<EstadoDeCampo, "cursor" | "hasta" | "i" | "cerrada">>({ cursor: borrador.texto.length, i: 0, cerrada: null });
  const ponCursor = useRef<{ desde: number; hasta: number } | null>(null);
  const montado = useRef(false);
  const id = useId();

  // Todo lo que decide el campo está en estado/campo.ts: aquí se le pasa cada evento y se pinta lo que devuelve.
  const estado: EstadoDeCampo = { ...suyo, texto: borrador.texto, elegidas: borrador.elegidas };
  const ctx: Contexto = { candidatos, yo, telefono, sale: !!onEsc, editaUltimo: !!onEditarUltimo, conArchivos: !!borrador.archivos?.length, conRegistros: !!borrador.registros?.length, formato };
  const { abierta, gente, cual } = listaDe(estado, ctx);

  useEffect(() => {
    const el = campo.current, primera = !montado.current;
    montado.current = true;
    if (!enfoca || !el) return;
    // Al cerrarse una edición: si la persona ya está en otro sitio (el hilo, un diálogo), no se le quita el foco.
    if (!primera && document.activeElement && document.activeElement !== document.body) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [enfoca]);
  // Crece con el texto (hasta el tope de la hoja de estilos).
  useLayoutEffect(() => {
    const el = campo.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [borrador.texto]);
  // Sin dependencias: elegir puede mover el cursor y dejar el mismo texto.
  useLayoutEffect(() => {
    if (ponCursor.current === null) return;
    campo.current?.setSelectionRange(ponCursor.current.desde, ponCursor.current.hasta);
    ponCursor.current = null;
  });

  const pon = (e: EstadoDeCampo) => {
    const el = campo.current, hasta = e.hasta ?? e.cursor;
    // Si el texto o el cursor no son los que ya tiene el campo, el cursor se pone después de pintar.
    if (el && (el.value !== e.texto || el.selectionStart !== e.cursor || el.selectionEnd !== hasta)) ponCursor.current = { desde: e.cursor, hasta };
    setSuyo({ cursor: e.cursor, hasta: e.hasta, i: e.i, cerrada: e.cerrada });
    if (e.texto !== borrador.texto || e.elegidas !== borrador.elegidas) onCambia({ ...borrador, texto: e.texto, elegidas: e.elegidas });
  };
  const tecla = (e: React.KeyboardEvent) => {
    const r = alTeclear(estado, { key: e.key, code: e.code, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, componiendo: e.nativeEvent.isComposing }, ctx);
    if (r.previene) e.preventDefault();
    if (r.frena) e.stopPropagation();
    if (r.estado !== estado) pon(r.estado);
    if (r.hace === "enviar") onIntro();
    if (r.hace === "salir") onEsc?.();
    if (r.hace === "editar-ultimo") onEditarUltimo?.();
  };
  return (
    <>
    {formato && <BarraDeFormato estado={estado} telefono={telefono} onMarca={(m) => { campo.current?.focus(); pon(alFormatear(estado, m)); }} />}
    <div className="chat-campo">
      {abierta && (
        <ul className="chat-campo-lista" id={id} role="listbox" aria-label={t("People to mention", "Personas para mencionar")}>
          {gente.map((p, n) => (
            <li key={p.id} id={id + n} role="option" aria-selected={n === cual} onMouseDown={(e) => e.preventDefault()} onClick={() => { pon(alElegir(estado, p)); campo.current?.focus(); }}>
              <Foto nombre={p.full_name} url={p.avatar_url} clase="chica" /><span className="chat-campo-nombre">{p.full_name}</span><small>{detalleDePersona(p)}</small>
            </li>
          ))}
        </ul>
      )}
      <textarea ref={campo} rows={1} value={borrador.texto} aria-label={etiqueta} placeholder={etiqueta} role="combobox" aria-autocomplete="list"
        aria-expanded={abierta} aria-controls={abierta ? id : undefined} aria-activedescendant={abierta ? id + cual : undefined}
        enterKeyHint={telefono ? "enter" : "send"}
        onChange={(e) => pon(alEscribir(estado, e.target.value, e.target.selectionStart, { ...ctx, componiendo: (e.nativeEvent as InputEvent).isComposing }))}
        onCompositionEnd={(e) => pon(alTerminarDeComponer(estado, e.currentTarget.value, e.currentTarget.selectionStart, ctx))}
        onSelect={(e) => { const n = alMoverCursor(estado, e.currentTarget.selectionStart, e.currentTarget.selectionEnd); if (n !== estado) pon(n); }} onKeyDown={tecla} />
    </div>
    </>
  );
}

/** Lo que sale del cuadro al enviar. Si solo lleva órdenes o rutas, «texto» ya es su frase. */
export interface Escrito { texto: string; menciones: string[]; adjuntos: AdjuntoPorEnviar[]; registros: Registro[]; tambien: boolean }

/** Con qué nombre se eligió lo que se envió, para «Deshacer»: con el mensaje solo viajan los ids. */
const etiquetas = new Map<string, string>();

/** El cuadro de escribir de una conversación o de un hilo. Lo que se queda a medias lo guarda quien lo monta (`onCambia`). */
export function CuadroDeEscribir({ c, inicial, onCambia, candidatos, etiqueta, casilla, editando = false, onEditarUltimo, onEnviar }: {
  c: string; inicial: Borrador; onCambia: (b: Borrador) => void; candidatos: readonly Persona[]; etiqueta: string;
  /** El texto de una casilla bajo el campo (en un hilo, «Enviar también al canal»). Sin él, no hay casilla. */
  casilla?: string;
  /** Se está editando un mensaje de la lista: al terminar, el foco vuelve a este cuadro. */
  editando?: boolean;
  onEditarUltimo?: () => void;
  onEnviar: (e: Escrito) => void;
}) {
  const { t, lang } = usePrefs();
  const { telefono } = useEntorno();
  const hay = useCapacidades();
  const form = useRef<HTMLFormElement>(null);
  const [eligiendo, setEligiendo] = useState<"orden" | "ruta" | null>(null);
  // El borrador guarda también lo que subía o falló al irse a otra conversación: al volver, el botón de adjuntar sigue subiendo.
  const [borrador, setBorrador] = useState<Borrador>(inicial);
  const [tambien, setTambien] = useState(false);
  // Lo que se le preguntó a iFloor (/orden, /ruta, /hoy, @iFloor): no se envía, y se contesta solo aquí.
  const [hecha, setHecha] = useState<PreguntaHecha | null>(null);
  // Y en el canal de los reportes de órdenes, «reports Filomena this month»: igual.
  const enReportes = useReportes()?.canal === c;
  const [consulta, setConsulta] = useState<ConsultaHecha | null>(null);
  const ultimo = useRef(borrador);
  const cambia = (b: Borrador) => { ultimo.current = b; setBorrador(b); onCambia(b); };
  const cambiaArchivos: CambiaArchivos = (f) => cambia({ ...ultimo.current, archivos: f(ultimo.current.archivos ?? []) });
  const archivos = borrador.archivos ?? [];
  const elegidos = borrador.registros ?? [];
  const alCampo = () => form.current?.querySelector("textarea")?.focus();
  const anade = (nuevos: RegistroElegido[]) => { cambia({ ...ultimo.current, registros: agrega(ultimo.current.registros ?? [], nuevos) }); setEligiendo(null); };
  // Al cerrarse un selector, el foco vuelve al campo (la entrada del menú que lo abrió ya no existe); el cursor sigue donde estaba.
  const elegia = useRef(false);
  useEffect(() => {
    if (!eligiendo && elegia.current) form.current?.querySelector("textarea")?.focus();
    elegia.current = !!eligiendo;
  }, [eligiendo]);
  const largo = largoDe(borrador.texto);
  const sobra = largo - LARGO_MAXIMO_DE_MENSAJE;
  const hayAlgo = largo > 0 || archivos.length > 0 || elegidos.length > 0;
  const puede = hayAlgo && sobra <= 0 && archivos.every((x) => x.estado === "listo");
  const envia = (comoMensaje = false) => {
    if (!puede) return;
    const p = comoMensaje ? null : leePregunta(borrador.texto);
    const q = !comoMensaje && !p && enReportes ? leeConsulta(borrador.texto, todayISO()) : null;
    setConsulta((x) => (q ? { c: q, texto: borrador.texto.trim(), n: (x?.n ?? 0) + 1 } : null));
    if (q) { setHecha(null); cambia({ ...ultimo.current, texto: "", elegidas: [] }); return; }
    if (p) {
      setHecha((x) => ({ p, texto: borrador.texto.trim(), n: (x?.n ?? 0) + 1 }));
      if (p.es !== "ayuda") cambia({ ...ultimo.current, texto: "", elegidas: [] });   // lo que no entiende se queda escrito
      return;
    }
    setHecha(null);
    const registros = elegidos.map((x) => x.registro);
    for (const x of elegidos) if (!x.generica) etiquetas.set(claveDeRegistro(x.registro), x.etiqueta);
    onEnviar({
      texto: cuerpoQueSale(borrador.texto, registros, lang), registros, menciones: mencionesDelTexto(borrador.texto, borrador.elegidas),
      adjuntos: archivos.flatMap((x) => x.subido ?? []), tambien: !!casilla && tambien,
    });
    cambia({ texto: "", elegidas: [] });
    setTambien(false);
  };
  const ofrece = sugerencias(borrador.texto, lang);
  const { TiraDeArchivos } = HUECOS;
  return (
    <>
    {hecha && <RespuestaDeIFloor key={hecha.n} hecha={hecha} onCerrar={() => { setHecha(null); if (!telefono) alCampo(); }} onComoMensaje={() => envia(true)}
      onCompartir={(r) => onEnviar({ texto: fraseDe([r], lang), registros: [r], menciones: [], adjuntos: [], tambien: false })} />}
    {consulta && <RespuestaDeReportes key={"r" + consulta.n} hecha={consulta} onCerrar={() => { setConsulta(null); if (!telefono) alCampo(); }}
      onComoMensaje={() => { onEnviar({ texto: consulta.texto, registros: [], menciones: [], adjuntos: [], tambien: false }); setConsulta(null); }} />}
    <form ref={form} className="chat-cuadro" data-unsaved={hayAlgo ? "" : undefined} onSubmit={(e) => { e.preventDefault(); envia(); }}>
      <div className="chat-cuadro-caja">
        {hay.archivos && archivos.length > 0 && <div className="chat-cuadro-tira"><TiraDeArchivos hay={hay.archivos} archivos={archivos} onCambia={cambiaArchivos} /></div>}
        {elegidos.length > 0 && <div className="chat-cuadro-tira"><TiraDeRegistros elegidos={elegidos} onQuita={(clave) => { cambia({ ...ultimo.current, registros: quita(ultimo.current.registros ?? [], clave) }); if (!telefono) alCampo(); }} /></div>}
        {ofrece.length > 0 && <div className="chat-comandos" role="group" aria-label={t("Ask iFloor", "Preguntar a iFloor")}>{ofrece.map((x) => (
          <button key={x} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { cambia({ ...ultimo.current, texto: x + " " }); alCampo(); }}>{x}</button>
        ))}</div>}
        <MasDelCuadro c={c} archivos={archivos} onArchivos={cambiaArchivos} elegidos={elegidos} onElegir={setEligiendo} />
        <CampoConMenciones borrador={borrador} onCambia={(b) => cambia({ ...ultimo.current, texto: b.texto, elegidas: b.elegidas })} candidatos={candidatos} onIntro={() => envia()} onEditarUltimo={onEditarUltimo} enfoca={!telefono && !editando} etiqueta={etiqueta} />
        <button type="submit" className="chat-enviar" disabled={!puede} aria-label={t("Send", "Enviar")} title={t("Send", "Enviar")}
          onMouseDown={(e) => e.preventDefault() /* el campo no pierde el foco: en el teléfono no se cierra el teclado */}><Icono de="enviar" /></button>
      </div>
      {casilla && <label className="chat-casilla chat-cuadro-casilla"><input type="checkbox" checked={tambien} onChange={(e) => setTambien(e.target.checked)} /><span>{casilla}</span></label>}
      {sobra > 0 && <p className="chat-fallo" role="alert">{t(`Too long: remove ${sobra} characters.`, `Demasiado largo: quita ${sobra} caracteres.`)}</p>}
    </form>
    {/* Fuera del formulario: Intro en el buscador lo enviaría. */}
    {eligiendo === "orden" && <ElegirOrden elegidos={elegidos} onAnade={anade} onCerrar={() => setEligiendo(null)} />}
    {eligiendo === "ruta" && <ElegirRuta elegidos={elegidos} onAnade={anade} onCerrar={() => setEligiendo(null)} />}
    </>
  );
}

/**
 * «Mensaje enviado · Deshacer»: borra lo último que se envió y, si el cuadro no tiene texto, le devuelve el suyo (nunca la
 * frase) y sus órdenes y rutas. `vuelta` es la llave del cuadro: al devolvérselo se monta otra vez con él.
 */
export function useDeshacer(borrador: () => Borrador, onBorrador: (b: Borrador) => void) {
  const { t, lang } = usePrefs();
  const { chat, nombreDe, avisa } = useEntorno();
  const { textoDe } = useTextoDeError();
  const [vuelta, setVuelta] = useState(0);
  const { reciente, hace } = chat;
  const deshace = async () => {
    if (!reciente) return;
    hace.olvidaReciente();
    try {
      await hace.borrar(reciente.c, reciente.id);
      const b = borrador();
      if (b.texto) return;
      onBorrador({ ...b, ...loQueVuelve(reciente, b.registros ?? [], (r) => etiquetas.get(claveDeRegistro(r)) ?? etiquetaGenerica(r, todayISO(), t, lang)),
        elegidas: reciente.menciones.map((id) => ({ id, nombre: nombreDe(id) })) });
      setVuelta((n) => n + 1);
    } catch (e) { avisa(textoDe(e)); }
  };
  const aviso = <p className="chat-reciente" role="status">{t("Message sent", "Mensaje enviado")} · <button type="button" className="chat-enlace" onClick={() => void deshace()}>{t("Undo", "Deshacer")}</button></p>;
  return { vuelta, aviso };
}

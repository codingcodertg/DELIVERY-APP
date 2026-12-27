"use client";

import "./buscar.css";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { LETRAS_PARA_BUSCAR, recorteConMarcas } from "@/lib/chat/buscar";
import { RESULTADOS_POR_PAGINA, type ResultadoDeBusqueda } from "@/lib/chat/contrato";
import { cuandoCorto, horaDe, textoDeError } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { Dialogo, Icono, Signo, useEntorno } from "../Comunes";
import type { PropsDeBuscarMensajes } from "../HuecosDeLaParte2";
import { aLaVista } from "../SelectorDePersonas";
import { creaBuscador, SIN_BUSCAR } from "./buscador";

interface Props extends Omit<PropsDeBuscarMensajes, "onIr"> {
  /** Lleva el resultado entero: conversación, mensaje, seq e hilo. */
  onIr: (r: ResultadoDeBusqueda) => void;
  /** tarjeta: con su diálogo. panel: solo el contenido, para meterlo donde ya hay un marco. */
  forma?: "tarjeta" | "panel";
  hay?: boolean;
}

/** Buscar en los mensajes que puedo leer. Flechas para elegir, Enter para ir, Esc para cerrar. */
export function BuscarMensajes({ forma = "tarjeta", hay = true, ...p }: Props) {
  const { t } = usePrefs();
  if (!hay) return null;
  if (forma === "tarjeta") return <Dialogo titulo={t("Search messages", "Buscar en los mensajes")} onCerrar={p.onCerrar} clase="arriba"><Contenido {...p} /></Dialogo>;
  return (
    <section className="chat-buscar-panel" aria-label={t("Search messages", "Buscar en los mensajes")}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); p.onCerrar(); } }}>
      <Contenido {...p} enfoca />
    </section>
  );
}

function Contenido({ consulta, conversacionId, fuente, onIr, enfoca = false }: Omit<Props, "forma" | "hay"> & { enfoca?: boolean }) {
  const { t, lang } = usePrefs();
  const { chat, nombreDeFila } = useEntorno();
  const [texto, setTexto] = useState(consulta);
  const [soloAqui, setSoloAqui] = useState(false);
  const [e, setE] = useState(SIN_BUSCAR);
  const [i, setI] = useState(0);
  const laFuente = useRef(fuente);
  const campo = useRef<HTMLInputElement>(null);
  const [buscador] = useState(() => creaBuscador({ busca: (q, o) => laFuente.current.buscar(q, o), alCambiar: setE, porPagina: RESULTADOS_POR_PAGINA }));
  const id = useId();
  const donde = soloAqui ? conversacionId : null;

  useEffect(() => { laFuente.current = fuente; }, [fuente]);
  useEffect(() => { setI(0); buscador.escribe(texto, donde); }, [buscador, texto, donde]);
  useEffect(() => () => buscador.cierra(), [buscador]);
  useEffect(() => { if (enfoca) campo.current?.focus(); }, [enfoca]);

  const { filas, fichas, publicos } = chat.estado;
  const hoy = isoInTZ(new Date());
  const lista = useMemo(() => e.resultados.map((r) => ({ r, trozos: recorteConMarcas(r.cuerpo, e.de) })), [e.resultados, e.de]);
  const cual = Math.min(i, lista.length - 1);
  // Mientras se busca otra cosa, lo que se ve es de antes: Enter no lleva a un sitio que ya no se está buscando.
  const alDia = e.fase !== "buscando" && e.fase !== "corta";
  const tecla = (k: React.KeyboardEvent) => {
    if (k.nativeEvent.isComposing) return;
    if ((k.key === "ArrowDown" || k.key === "ArrowUp") && lista.length) { k.preventDefault(); setI((cual + (k.key === "ArrowDown" ? 1 : -1) + lista.length) % lista.length); }
    else if (k.key === "Enter") { k.preventDefault(); if (alDia && lista[cual]) onIr(lista[cual].r); }
  };
  const rotulo = t("Words in the message", "Palabras del mensaje");
  const n = lista.length;
  const cuantos = e.hayMas ? t(`${n} results, and there are more`, `${n} resultados, y hay más`) : n === 1 ? t("1 result", "1 resultado") : t(`${n} results`, `${n} resultados`);
  return (
    <div className="chat-buscar">
      <input ref={campo} type="text" data-foco value={texto} role="combobox" aria-label={rotulo} placeholder={rotulo} aria-expanded={n > 0} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={n ? id + cual : undefined} autoComplete="off" enterKeyHint="search" maxLength={200} onChange={(x) => setTexto(x.target.value)} onKeyDown={tecla} />
      {conversacionId && (
        <label className="chat-casilla"><input type="checkbox" checked={soloAqui} onChange={(x) => setSoloAqui(x.target.checked)} /><span>{t("Only in this conversation", "Solo en esta conversación")}</span></label>
      )}
      <p className="chat-nota" role="status">
        {e.fase === "corta" ? t(`Type at least ${LETRAS_PARA_BUSCAR} letters.`, `Escribe al menos ${LETRAS_PARA_BUSCAR} letras.`)
          : e.fase === "buscando" ? t("Searching…", "Buscando…")
          : e.fase === "fallo" ? "" : n === 0 ? t("No messages with that.", "No hay mensajes con eso.") : cuantos}
      </p>
      {e.fase === "fallo" && (
        <p className="chat-fallo" role="alert">{textoDeError(e.codigo ?? "sin-conexion", t)} <button type="button" className="chat-enlace" onClick={buscador.reintenta}>{t("Try again", "Reintentar")}</button></p>
      )}
      <ul id={id} className={"chat-hallazgos" + (alDia ? "" : " viejos")} role="listbox" aria-label={t("Messages found", "Mensajes encontrados")} aria-busy={e.fase === "buscando"}>
        {lista.map(({ r, trozos }, k) => {
          const fila = filas.find((f) => f.conversacion_id === r.conversacion_id);
          const canal = fila ? null : fichas.get(r.conversacion_id) ?? publicos?.find((c) => c.id === r.conversacion_id) ?? null;
          const cuando = cuandoCorto(r.creado_en, hoy, lang), hora = horaDe(r.creado_en, lang);
          return (
            <li key={r.mensaje_id} id={id + k} role="option" aria-selected={k === cual} ref={k === cual ? aLaVista : undefined} onClick={() => onIr(r)}>
              <div className="chat-hallazgo-cabeza">
                {(fila ?? canal) && <Signo de={(fila ?? canal)!} />}
                <strong>{fila ? nombreDeFila(fila) : canal ? nombreDeFila({ tipo: canal.tipo, nombre: canal.nombre, miembros: null }) : t("Conversation", "Conversación")}</strong>
                <time dateTime={r.creado_en}>{cuando === hora ? hora : `${cuando}, ${hora}`}</time>
              </div>
              <p><b>{r.autor_nombre}</b>{r.hilo_de && <small> · <Icono de="hilo" tam={12} /> {t("in a thread", "en un hilo")}</small>}</p>
              <p className="chat-hallazgo-texto">{trozos.map((x, j) => (x.marca ? <mark key={j}>{x.texto}</mark> : x.texto))}</p>
            </li>
          );
        })}
      </ul>
      {alDia && e.hayMas && (
        <button type="button" className="btn btn-ghost btn-sm chat-buscar-mas" disabled={e.fase === "mas"} onClick={buscador.mas}>
          {e.fase === "mas" ? t("Loading…", "Cargando…") : e.fase === "fallo-mas" ? t("Couldn't load. Try again", "No se pudo cargar. Reintentar") : t("More results", "Más resultados")}
        </button>
      )}
    </div>
  );
}

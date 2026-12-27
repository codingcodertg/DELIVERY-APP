"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Persona } from "@/lib/chat/contrato";
import { etiquetaDeDia, renglones } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { Icono, useCapacidades, useEntorno } from "./Comunes";
import type { Hilera } from "./estado/reductor";
import { Edicion, MensajeEnLista, PieDelHilo, Saliendo, teclasDeLista, useAcciones, type Permisos } from "./Mensaje";

const CERCA_DEL_FINAL = 48;
const CERCA_DEL_PRINCIPIO = 300;

/** Los mensajes de una conversación, del más viejo al más nuevo. Se monta de nuevo con cada conversación (`key`). */
export function ListaDeMensajes({ c, hilera, candidatos, permisos, resalta, tramo = false }: {
  c: string; hilera: Hilera; candidatos: readonly Persona[]; permisos: Permisos;
  /** Son mensajes de antes, sueltos (se saltó a uno): ni aquí empieza la conversación ni esto es el final. */
  tramo?: boolean;
  /** Un mensaje al que se llegó por su dirección: se lleva a la vista y se marca un momento. */
  resalta: string | null;
}) {
  const { t, lang } = usePrefs();
  const { chat, yo } = useEntorno();
  const hay = useCapacidades();
  const a = useAcciones(c, permisos, false);
  const { hace } = chat;
  const caja = useRef<HTMLDivElement>(null);
  const previo = useRef<{ alto: number; primero: string | undefined; pendientes: number } | null>(null);
  const pegado = useRef(true);
  const [abajo, setAbajo] = useState(true);
  const { mensajes, pendientes, raya, hayMas, antiguos } = hilera;
  // Los hilos que se quedaron sin su primer mensaje, en el tramo que está cargado (los de más atrás saldrán con sus páginas).
  const desde = hayMas || tramo ? mensajes[0]?.seq ?? 0 : 0, hasta = tramo ? mensajes.at(-1)?.seq ?? 0 : Infinity;
  const borrados = hay.hilos ? [...chat.estado.hilos.values()].filter((h) => h.conversacion_id === c && h.raiz_borrada && h.raiz_seq >= desde && h.raiz_seq <= hasta) : [];
  const filas = renglones(mensajes, { raya, yo, borrados });
  const hoy = isoInTZ(new Date());

  const mira = useCallback(() => {
    const el = caja.current;
    if (!el) return;
    pegado.current = el.scrollHeight - el.scrollTop - el.clientHeight < CERCA_DEL_FINAL;
    setAbajo(pegado.current);
    hace.ponAlFinal(pegado.current);
  }, [hace]);
  const alFinal = useCallback(() => { const el = caja.current; if (el) el.scrollTop = el.scrollHeight; mira(); }, [mira]);

  // Dónde queda la vista: al entrar, en la raya «Nuevos» o al final; al llegar algo, al final si ya estaba ahí (o lo
  // escribí yo); al cargar anteriores, donde estaba.
  useLayoutEffect(() => {
    const el = caja.current;
    if (!el) return;
    const antes = previo.current;
    const primero = mensajes[0]?.id;
    if (!antes) {
      const marca = el.querySelector<HTMLElement>("[data-nuevos]");
      el.scrollTop = marca ? marca.offsetTop - el.clientHeight / 4 : el.scrollHeight;
    } else if (pegado.current || pendientes.length > antes.pendientes) el.scrollTop = el.scrollHeight;
    else if (antes.primero !== primero) el.scrollTop += el.scrollHeight - antes.alto;
    previo.current = { alto: el.scrollHeight, primero, pendientes: pendientes.length };
    mira();
  }, [mensajes, pendientes, mira]);
  useEffect(() => () => hace.ponAlFinal(false), [hace]);
  // Al crecer el cuadro de escribir o salir el teclado, el final sigue a la vista.
  useEffect(() => {
    const el = caja.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(() => { if (pegado.current) el.scrollTop = el.scrollHeight; });
    o.observe(el);
    // También crece por dentro: las reacciones, los pies de hilo y las fotos llegan después del texto.
    if (el.lastElementChild) o.observe(el.lastElementChild);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    if (!resalta) return;
    caja.current?.querySelector<HTMLElement>(`[data-mensaje="${CSS.escape(resalta)}"]`)?.scrollIntoView({ block: "center" });
    mira();
  }, [resalta, mira]);

  const alRodar = () => {
    mira();
    const el = caja.current;
    if (el && el.scrollTop < CERCA_DEL_PRINCIPIO && hayMas && antiguos === "quieto") void hace.antiguos(c);
  };

  // Lo último que dijo otra persona estando aquí, para un lector de pantalla (lo antiguo que se carga no se lee solo).
  const [dicho, setDicho] = useState("");
  const vistoHasta = useRef(mensajes.at(-1)?.seq ?? 0);
  useEffect(() => {
    const m = mensajes.at(-1);
    if (!m || m.seq <= vistoHasta.current) return;
    vistoHasta.current = m.seq;
    if (m.autor_id !== yo) setDicho(`${m.autor_nombre}: ${m.cuerpo.slice(0, 200) || t("files", "archivos")}`);
  }, [mensajes, yo, t]);

  const editado = a.editando ? mensajes.find((m) => m.id === a.editando) : undefined;
  return (
    <>
      <div ref={caja} className="chat-rollo" onScroll={alRodar} onKeyDown={(e) => teclasDeLista(e, caja.current, (id) => mensajes.find((m) => m.id === id), a.abreHoja)}>
        {hayMas && (
          <button type="button" className="btn btn-ghost btn-sm chat-anteriores" disabled={antiguos === "cargando"} onClick={() => void hace.antiguos(c)}>
            {antiguos === "cargando" ? t("Loading…", "Cargando…") : antiguos === "error" ? t("Couldn't load. Try again", "No se pudo cargar. Reintentar") : t("Earlier messages", "Mensajes anteriores")}
          </button>
        )}
        {!hayMas && !tramo && mensajes.length + pendientes.length > 0 && <p className="chat-nota chat-principio">{t("This is the beginning of the conversation.", "Aquí empieza la conversación.")}</p>}
        {mensajes.length + pendientes.length + borrados.length === 0 && <p className="chat-vacio">{t("No messages yet.", "Todavía no hay mensajes.")}</p>}
        <ol className="chat-lista" aria-label={t("Messages", "Mensajes")}>
          {filas.map((r) => {
            if (r.clase === "dia") return <li key={r.clave} className="chat-dia"><span>{etiquetaDeDia(r.dia, hoy, lang)}</span></li>;
            if (r.clase === "nuevos") return <li key={r.clave} className="chat-nuevos" data-nuevos><span>{t("New", "Nuevos")}</span></li>;
            if (r.clase === "borrado") return (
              <li key={r.clave} className="chat-mensaje cabeza chat-borrado">
                <span aria-hidden className="chat-borrado-hueco"><Icono de="borrar" tam={16} /></span>
                <div className="chat-mensaje-cuerpo"><p className="chat-nota">{t("This message was deleted", "Este mensaje se borró")}</p><PieDelHilo h={r.hilo} /></div>
              </li>
            );
            const m = r.mensaje;
            if (editado && m.id === editado.id) return <Edicion key={r.clave} m={m} candidatos={candidatos} onCerrar={a.dejaDeEditar} />;
            return <MensajeEnLista key={r.clave} m={m} cabeza={r.cabeza} resaltado={resalta === m.id} conTab={m === mensajes.at(-1)} a={a} />;
          })}
          {pendientes.map((p) => <Saliendo key={p.id} p={p} />)}
        </ol>
      </div>
      {!abajo && (chat.estado.filas.find((f) => f.conversacion_id === c)?.sin_leer ?? 0) > 0 && (
        <button type="button" className="chat-hay-nuevos" onClick={alFinal}><Icono de="abajo" tam={16} /> {t("Go to the latest messages", "Ir a los últimos mensajes")}</button>
      )}
      <p className="chat-oculto" aria-live="polite">{dicho}</p>
      {a.ventanas}
    </>
  );
}

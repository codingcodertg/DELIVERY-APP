"use client";

import "./archivos.css";
import { useEffect, useRef } from "react";
import { tamanoEnPalabras } from "@/lib/chat/archivos";
import type { Rechazado } from "@/lib/chat/adjuntos-de-pantalla";
import { ARCHIVOS_POR_MENSAJE, TAMANO_MAXIMO_DE_ARCHIVO, TIPOS_DE_ARCHIVO } from "@/lib/chat/contrato";
import type { Traduce } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { Icono, Menu, useEntorno } from "../Comunes";
import type { PropsDeBotonDeAdjuntar } from "../HuecosDeLaParte2";
import { useArchivosPorEnviar } from "./useArchivosPorEnviar";

/** Con las extensiones además de los tipos: hay computadoras que no saben el tipo de un CSV o de un HEIC. */
const TODO = [...TIPOS_DE_ARCHIVO, ".heic", ".csv", ".docx", ".xlsx", ".pptx"].join(",");
/** Dónde se pueden soltar archivos: el hilo o la conversación entera, no solo el cuadro. */
const ZONA = ".chat-panel-hilo, .chat-conv";
const traeArchivos = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

function porQue(r: Rechazado, t: Traduce): string {
  switch (r.motivo) {
    case "tipo": return t("this type of file can't be attached", "este tipo de archivo no se puede adjuntar");
    case "tamano": return t(`it's over ${tamanoEnPalabras(TAMANO_MAXIMO_DE_ARCHIVO)}`, `pasa de ${tamanoEnPalabras(TAMANO_MAXIMO_DE_ARCHIVO)}`);
    case "vacio": return t("the file is empty", "el archivo está vacío");
    case "cuantos": return t(`${ARCHIVOS_POR_MENSAJE} files per message at most`, `${ARCHIVOS_POR_MENSAJE} archivos por mensaje como máximo`);
  }
}

/**
 * Adjuntar: el botón y, con él, pegar una imagen en el cuadro y soltar archivos sobre la conversación. En el teléfono pregunta
 * de dónde (cámara, fotos o archivos). Lo que no se admite se dice aquí mismo, archivo por archivo, y no llega a la lista.
 */
export function BotonDeAdjuntar({ conversacionId, archivos, onCambia, fuente, hay = true }: PropsDeBotonDeAdjuntar & { hay?: boolean }) {
  const { t } = usePrefs();
  const { telefono } = useEntorno();
  const caja = useRef<HTMLSpanElement>(null);
  const deTodo = useRef<HTMLInputElement>(null), deFotos = useRef<HTMLInputElement>(null), deCamara = useRef<HTMLInputElement>(null);
  const { agrega, rechazados, olvidaRechazados } = useArchivosPorEnviar({ fuente, conversacionId, archivos, onCambia });
  const suelta = t("Drop the files here", "Suelta aquí los archivos");

  useEffect(() => {
    const cuadro = caja.current?.closest("form");
    if (!cuadro) return;
    const pega = (e: ClipboardEvent) => {
      const d = e.clipboardData;
      // Una hoja de cálculo copia el texto Y una foto de las celdas: si hay texto, lo que se quería era el texto.
      if (!d?.files.length || d.getData("text/plain")) return;
      e.preventDefault();
      agrega(d.files);
    };
    cuadro.addEventListener("paste", pega);
    return () => cuadro.removeEventListener("paste", pega);
  }, [agrega, hay]);

  useEffect(() => {
    const zona = caja.current?.closest<HTMLElement>(ZONA);
    if (!zona) return;
    const quita = () => { delete zona.dataset.soltando; };
    const encima = (e: DragEvent) => { if (!traeArchivos(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = "copy"; zona.dataset.soltando = suelta; };
    const sale = (e: DragEvent) => { if (!zona.contains(e.relatedTarget as Node | null)) quita(); };
    const cae = (e: DragEvent) => { if (!traeArchivos(e)) return; e.preventDefault(); quita(); agrega(e.dataTransfer!.files); };
    // Soltarlo fuera de la zona abriría el archivo en lugar del chat, y se perdería lo escrito.
    const fuera = (e: DragEvent) => { if (traeArchivos(e) && !e.defaultPrevented) { e.preventDefault(); e.dataTransfer!.dropEffect = "none"; } };
    zona.addEventListener("dragover", encima); zona.addEventListener("dragleave", sale); zona.addEventListener("drop", cae);
    window.addEventListener("dragover", fuera); window.addEventListener("drop", fuera);
    return () => {
      quita();
      zona.removeEventListener("dragover", encima); zona.removeEventListener("dragleave", sale); zona.removeEventListener("drop", cae);
      window.removeEventListener("dragover", fuera); window.removeEventListener("drop", fuera);
    };
  }, [agrega, suelta, hay]);

  if (!hay) return null;
  const elige = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = [...(e.target.files ?? [])];
    e.target.value = "";   // para poder elegir otra vez el mismo
    if (f.length) agrega(f);
    if (!telefono) caja.current?.closest("form")?.querySelector("textarea")?.focus();
  };
  const rotulo = t("Attach files", "Adjuntar archivos");
  return (
    <span ref={caja} className="chat-adjuntar">
      {telefono ? (
        <Menu etiqueta={rotulo} icono="mas">
          {(cierra) => (
            <>
              <button type="button" role="menuitem" onClick={() => { cierra(); deCamara.current?.click(); }}>{t("Take a photo", "Tomar una foto")}</button>
              <button type="button" role="menuitem" onClick={() => { cierra(); deFotos.current?.click(); }}>{t("Photos and videos", "Fotos y videos")}</button>
              <button type="button" role="menuitem" onClick={() => { cierra(); deTodo.current?.click(); }}>{t("Files", "Archivos")}</button>
            </>
          )}
        </Menu>
      ) : <button type="button" className="chat-icono" aria-label={rotulo} title={rotulo} onClick={() => deTodo.current?.click()}><Icono de="mas" /></button>}
      <input ref={deTodo} type="file" multiple hidden accept={TODO} onChange={elige} />
      <input ref={deFotos} type="file" multiple hidden accept="image/*,video/*" onChange={elige} />
      <input ref={deCamara} type="file" hidden accept="image/*" capture="environment" onChange={elige} />
      {rechazados.length > 0 && (
        <span className="chat-rechazados" role="alert">
          <strong>{rechazados.length === 1 ? t("1 file wasn't attached", "1 archivo no se adjuntó") : t(`${rechazados.length} files weren't attached`, `${rechazados.length} archivos no se adjuntaron`)}</strong>
          <button type="button" className="chat-icono" aria-label={t("Close", "Cerrar")} title={t("Close", "Cerrar")} onClick={olvidaRechazados}><Icono de="cerrar" tam={16} /></button>
          <span className="chat-rechazados-lista">{rechazados.map((r, i) => <span key={i}><b>{r.nombre}</b>: {porQue(r, t)}</span>)}</span>
        </span>
      )}
    </span>
  );
}

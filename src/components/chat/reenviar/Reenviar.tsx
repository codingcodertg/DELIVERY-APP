"use client";

import "./reenviar.css";
import { useEffect, useId, useRef, useState } from "react";
import { LARGO_MAXIMO_DE_MENSAJE, type FilaDeResumen, type Mensaje } from "@/lib/chat/contrato";
import { cuerpoLlano } from "@/lib/chat/formato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { recorte } from "@/lib/chat/hilos";
import { creaReenvio, destinos, enviosDe, sePuedeReenviar, type IdsDelReenvio, type Reenvio } from "@/lib/chat/reenviar";
import { motivoSinEscribir } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { Dialogo, Fallo, Signo, useEntorno, useTextoDeError } from "../Comunes";
import { aLaVista } from "../SelectorDePersonas";

export { sePuedeReenviar };

/** Reenviar un mensaje a UNA conversación mía, con una nota si se quiere. Llega como mensaje mío, con el mismo texto y las mismas fichas. */
export function Reenviar({ m, onCerrar }: { m: Mensaje; onCerrar: () => void }) {
  const { t } = usePrefs();
  const { chat, avisa, nombreDeFila } = useEntorno();
  const { textoDe } = useTextoDeError();
  const [destino, setDestino] = useState<FilaDeResumen | null>(null);
  const [nota, setNota] = useState("");
  const [ids] = useState<IdsDelReenvio>(() => ({ nota: crypto.randomUUID(), copia: crypto.randomUUID() }));
  const [paso, setPaso] = useState<"quieto" | "enviando" | "fallo">("quieto");
  const [error, setError] = useState<string | null>(null);
  /** Algo salió, o pudo salir: el destino y la nota ya no se tocan, solo se reintenta. */
  const [fijo, setFijo] = useState(false);
  const reenvio = useRef<Reenvio | null>(null);
  const abierto = useRef(true);
  useEffect(() => { abierto.current = true; return () => { abierto.current = false; }; }, []);

  const { estado, hace } = chat;
  const borrado = estado.quitados.has(m.id);
  const conArchivos = !!estado.adjuntos.get(m.id)?.length;
  const quieto = paso !== "enviando" && !fijo;
  const nombreDelDestino = (f: FilaDeResumen) => (f.tipo === "canal" ? "#" : "") + nombreDeFila(f);

  const envia = async () => {
    if (!destino || paso === "enviando" || (borrado && !fijo)) return;
    const c = destino.conversacion_id;
    setPaso("enviando"); setError(null);
    const este = (reenvio.current ??= creaReenvio(enviosDe(m, { destino: c, nota, ids }), (e) => fuenteDelChat().enviar(e)));
    try {
      await este.manda();
      // Lo mío llega por la señal. Sin ella (se cortó el vivo), si esa conversación ya está cargada, se pone al día una vez.
      if (estado.enVivo !== "conectado" && estado.hileras.has(c)) void hace.ponteAlDia(c);
      avisa(t("Forwarded to", "Reenviado a") + " " + nombreDelDestino(destino));
      if (abierto.current) onCerrar();
    } catch (e) {
      const sinNota = este.salio(ids.copia) ? t("The message was forwarded, but the note wasn't sent.", "El mensaje se reenvió, pero la nota no salió.") : null;
      // Se cerró el diálogo mientras salía: el fallo se dice igual.
      if (!abierto.current) { avisa((sinNota ?? t("The message wasn't forwarded.", "El mensaje no se reenvió.")) + " " + textoDe(e)); return; }
      if (este.sePuedeCambiar()) reenvio.current = null; else setFijo(true);
      setError((sinNota ? sinNota + " " : "") + textoDe(e)); setPaso("fallo");
    }
  };

  return (
    <Dialogo titulo={t("Forward message", "Reenviar mensaje")} onCerrar={onCerrar} clase="chat-reenviar">
      <blockquote className="chat-reenviar-original"><strong>{m.autor_nombre}</strong>{recorte(cuerpoLlano(m), 200)}</blockquote>
      {conArchivos && <p className="chat-nota">{t("Files aren't forwarded: only the text goes.", "Los archivos no se reenvían: va solo el texto.")}</p>}
      {destino ? (
        <>
          <p className="chat-rotulo">{t("To", "Para")}</p>
          <div className="chat-reenviar-destino">
            <Signo de={destino} /><span>{nombreDeFila(destino)}</span>
            {quieto && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDestino(null); setError(null); setPaso("quieto"); }}>{t("Change", "Cambiar")}</button>}
          </div>
          <Nota valor={nota} onCambia={setNota} fija={!quieto} />
        </>
      ) : <Destinos onElige={setDestino} />}
      <Fallo texto={borrado && !fijo ? t("This message was deleted.", "Este mensaje se borró.") : error} />
      {destino && (
        <div className="chat-dialogo-pie">
          <button type="button" className="btn btn-ghost" onClick={onCerrar}>{quieto ? t("Cancel", "Cancelar") : t("Close", "Cerrar")}</button>
          <button type="button" className="btn btn-primary" aria-disabled={paso === "enviando" || (borrado && !fijo)} onClick={() => void envia()}>
            {paso === "enviando" ? t("Sending…", "Enviando…") : paso === "fallo" ? t("Try again", "Reintentar") : t("Forward", "Reenviar")}
          </button>
        </div>
      )}
    </Dialogo>
  );
}

/** Al elegir destino, el buscador se va: el foco pasa aquí, para que no se pierda fuera del diálogo. */
function Nota({ valor, onCambia, fija }: { valor: string; onCambia: (s: string) => void; fija: boolean }) {
  const { t } = usePrefs();
  const id = useId(), campo = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { campo.current?.focus(); }, []);
  return (
    <div className="chat-dato">
      <label htmlFor={id}>{t("Note (optional)", "Nota (opcional)")}</label>
      <textarea ref={campo} id={id} className="chat-reenviar-nota" rows={2} maxLength={LARGO_MAXIMO_DE_MENSAJE} value={valor} readOnly={fija} onChange={(e) => onCambia(e.target.value)} />
    </div>
  );
}

/** Mis conversaciones, con buscador. Flechas y Enter, como en «Ir a…». Fuera las archivadas y las que ya se sabe que no me dejan escribir. */
function Destinos({ onElige }: { onElige: (f: FilaDeResumen) => void }) {
  const { t } = usePrefs();
  const { chat, yo, soyAdmin, nombreDeFila } = useEntorno();
  const { filas, fichas, publicos, personas } = chat.estado;
  const [consulta, setConsulta] = useState("");
  const [i, setI] = useState(0);
  const id = useId(), campo = useRef<HTMLInputElement>(null);
  useEffect(() => { campo.current?.focus(); }, []);
  const puedo = (f: FilaDeResumen) => motivoSinEscribir({ ficha: fichas.get(f.conversacion_id) ?? publicos?.find((c) => c.id === f.conversacion_id) ?? null, fila: f, soyAdmin, yo, personas }) === null;
  const lista = destinos(consulta, { filas, yo, nombre: nombreDeFila, puedo });
  const cual = Math.min(i, lista.length - 1);
  const tecla = (e: React.KeyboardEvent) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && lista.length) { e.preventDefault(); setI((cual + (e.key === "ArrowDown" ? 1 : -1) + lista.length) % lista.length); }
    else if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); if (lista[cual]) onElige(lista[cual]); }
  };
  const rotulo = t("Search a channel or person", "Buscar un canal o persona");
  return (
    <>
      <input ref={campo} type="text" data-foco value={consulta} role="combobox" aria-label={rotulo} placeholder={rotulo} aria-expanded={lista.length > 0} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={lista.length ? id + cual : undefined} autoComplete="off" onChange={(e) => { setConsulta(e.target.value); setI(0); }} onKeyDown={tecla} />
      <ul id={id} className="chat-opciones" role="listbox" aria-label={rotulo}>
        {lista.map((f, n) => (
          <li key={f.conversacion_id} id={id + n} role="option" aria-selected={n === cual} ref={n === cual ? aLaVista : undefined} onClick={() => onElige(f)}><Signo de={f} /><span>{nombreDeFila(f)}</span></li>
        ))}
      </ul>
      {lista.length === 0 && <p className="chat-nota">{t("Nothing matches.", "Nada coincide.")}</p>}
    </>
  );
}

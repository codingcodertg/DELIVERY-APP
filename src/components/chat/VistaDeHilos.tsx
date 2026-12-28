"use client";

import { useEffect, useState } from "react";
import { cuantasNuevas, cuantasRespuestas, recorte, tieneNuevas } from "@/lib/chat/hilos";
import type { MiHilo } from "@/lib/chat/contrato";
import { cuerpoLlano } from "@/lib/chat/formato";
import { ultimaRespuesta } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { Esqueleto } from "./BarraLateral";
import { Icono, useEntorno } from "./Comunes";
import { EnLaBarra } from "./MarcoDelChat";
import { RAICES_DE_UNA_VEZ } from "./estado/useChat";

/** Los hilos que sigo, primero los que tienen respuestas nuevas. Tocar uno abre su conversación con el hilo abierto. */
export function VistaDeHilos() {
  const { t } = usePrefs();
  const { chat, telefono, veHilos } = useEntorno();
  const { misHilos, misHilosFallo, raices } = chat.estado;
  const { hace } = chat;
  const [cuantos, setCuantos] = useState(RAICES_DE_UNA_VEZ);
  const lista = (misHilos ?? []).slice(0, cuantos);
  const faltan = lista.filter((h) => !raices.has(h.raiz_id)).map((h) => h.raiz_id).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando falta el texto de alguno
  useEffect(() => { if (faltan) void hace.traeRaices(lista); }, [hace, faltan]);
  const titulo = t("Threads", "Hilos");
  return (
    <main className="chat-conv" aria-label={titulo}>
      {telefono ? (
        <EnLaBarra>
          <button type="button" className="chat-barra-boton" aria-label={t("Back to conversations", "Volver a las conversaciones")} onClick={() => veHilos(false)}><Icono de="atras" tam={22} /></button>
          <span className="chat-barra-nombre"><strong>{titulo}</strong></span>
        </EnLaBarra>
      ) : <header className="chat-conv-cabeza"><h2><span className="chat-signo"><Icono de="hilo" /></span> <span>{titulo}</span></h2><p className="chat-conv-tema">{t("The threads you follow", "Los hilos que sigues")}</p></header>}
      <div className="chat-rollo">
        {misHilos === null && !misHilosFallo && <Esqueleto renglones={6} />}
        {misHilosFallo && (
          <p className="chat-nota chat-principio" role="alert">{t("Your threads couldn't be loaded.", "No se pudieron cargar tus hilos.")}{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void hace.misHilos()}>{t("Try again", "Reintentar")}</button></p>
        )}
        {misHilos?.length === 0 && (
          <div className="chat-vacio">
            <p>{t("You don't follow any threads yet.", "Todavía no sigues ningún hilo.")}</p>
            <p className="chat-nota">{t("When you reply in a thread, someone replies to you, or you're mentioned in one, it shows up here.", "Cuando respondas en un hilo, te respondan o te mencionen en uno, saldrá aquí.")}</p>
          </div>
        )}
        <ul className="chat-hilos">{lista.map((h) => <li key={h.raiz_id}><FilaDeHilo h={h} /></li>)}</ul>
        {(misHilos?.length ?? 0) > cuantos && <button type="button" className="btn btn-ghost btn-sm chat-anteriores" onClick={() => setCuantos((n) => n + RAICES_DE_UNA_VEZ)}>{t("Show more", "Ver más")}</button>}
      </div>
    </main>
  );
}

function FilaDeHilo({ h }: { h: MiHilo }) {
  const { t, lang } = usePrefs();
  const { chat, abreHilo, nombreDeFila } = useEntorno();
  const { filas, fichas, publicos, raices } = chat.estado;
  const fila = filas.find((f) => f.conversacion_id === h.conversacion_id);
  const ficha = fichas.get(h.conversacion_id) ?? publicos?.find((p) => p.id === h.conversacion_id);
  const nombre = fila ? (fila.tipo === "canal" ? "#" : "") + nombreDeFila(fila) : ficha?.nombre ? "#" + ficha.nombre : t("Conversation", "Conversación");
  const raiz = raices.get(h.raiz_id);
  return (
    <button type="button" className={"chat-hilo-fila" + (tieneNuevas(h) ? " nuevo" : "")} onClick={() => abreHilo(h.raiz_id, h.conversacion_id)}>
      <span className="chat-hilo-fila-donde"><span>{nombre}</span>{tieneNuevas(h) && <span className="chat-num">{cuantasNuevas(h.nuevas, t)}</span>}</span>
      <span className="chat-hilo-fila-texto">
        {h.raiz_borrada || raiz === null ? <em>{t("This message was deleted", "Este mensaje se borró")}</em>
          : raiz ? <><strong>{raiz.autor_nombre}</strong> {recorte(cuerpoLlano(raiz)) || t("(files)", "(archivos)")}</> : t("Loading…", "Cargando…")}
      </span>
      <small>{cuantasRespuestas(h.respuestas, t)}{h.ultima_en && <> · {ultimaRespuesta(h.ultima_en, isoInTZ(new Date()), lang)}</>}</small>
    </button>
  );
}

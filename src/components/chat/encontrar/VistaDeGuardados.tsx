"use client";

import "./encontrar.css";
import { useEffect, useRef, useState } from "react";
import type { Mensaje } from "@/lib/chat/contrato";
import { renglonesDeGuardados } from "@/lib/chat/encontrar";
import { usePrefs } from "@/lib/prefs";
import { Esqueleto } from "../BarraLateral";
import { Icono, useEntorno, useTextoDeError } from "../Comunes";
import { EnLaBarra } from "../MarcoDelChat";
import { LoQueDice } from "./LoQueDice";
import { libretasDe, useGuardados } from "./libretas";

/** Lo que guardé para después. Solo lo veo yo: «Por hacer» y «Hechos». */
export function VistaDeGuardados() {
  const { t } = usePrefs();
  const { chat, yo, telefono, veVista, avisa } = useEntorno();
  const { textoDe } = useTextoDeError();
  const { guardados: libreta } = libretasDe(yo);
  const { lista } = useGuardados(yo);
  const [hecho, setHecho] = useState(false);
  const rollo = useRef<HTMLDivElement>(null);
  useEffect(() => { void libreta.abre(); }, [libreta]);
  useEffect(() => { void libreta.abreLista(hecho); return () => libreta.cierraLista(); }, [libreta, hecho]);

  const titulo = t("Saved", "Guardados");
  const renglones = lista ? renglonesDeGuardados(lista, chat.estado.quitados) : [];
  // El renglón se va con su botón: el foco se queda en la lista.
  const cambia = async (que: () => Promise<unknown>) => {
    rollo.current?.focus({ preventScroll: true });
    try { await que(); } catch (e) { avisa(textoDe(e)); }
  };
  return (
    <main className="chat-conv" aria-label={titulo}>
      {telefono ? (
        <EnLaBarra>
          <button type="button" className="chat-barra-boton" aria-label={t("Back to conversations", "Volver a las conversaciones")} onClick={() => veVista(null)}><Icono de="atras" tam={22} /></button>
          <span className="chat-barra-nombre"><strong>{titulo}</strong></span>
        </EnLaBarra>
      ) : <header className="chat-conv-cabeza"><h2><span className="chat-signo"><Icono de="marcador" /></span> <span>{titulo}</span></h2><p className="chat-conv-tema">{t("Only you can see this", "Solo lo ves tú")}</p></header>}
      <div className="chat-guardados-pestanas" role="group" aria-label={titulo}>
        <button type="button" aria-pressed={!hecho} onClick={() => setHecho(false)}>{t("To do", "Por hacer")}</button>
        <button type="button" aria-pressed={hecho} onClick={() => setHecho(true)}>{t("Done", "Hechos")}</button>
      </div>
      <div ref={rollo} className="chat-rollo" tabIndex={-1}>
        {(!lista || lista.carga === "cargando") && <Esqueleto renglones={6} />}
        {lista?.carga === "error" && (
          <p className="chat-nota chat-principio" role="alert">{t("Your saved messages couldn't be loaded.", "No se pudieron cargar tus guardados.")}{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void libreta.abreLista(hecho)}>{t("Try again", "Reintentar")}</button></p>
        )}
        {lista?.carga === "lista" && !renglones.length && !lista.hayMas && (
          <div className="chat-vacio"><p>{hecho ? t("Nothing done yet.", "Todavía no hay nada hecho.") : t("You have nothing saved. Save a message from its menu.", "No tienes nada guardado. Guarda un mensaje desde su menú.")}</p></div>
        )}
        <ul>
          {renglones.map((g) => (
            <Renglon key={g.mensaje_id} m={g.mensaje} hecho={hecho}
              onHecho={() => void cambia(() => libreta.hecho(g.mensaje_id, !hecho))} onQuitar={() => void cambia(() => libreta.guardar(g.mensaje_id, false))} />
          ))}
        </ul>
        {lista?.mas === "error" && <p className="chat-nota chat-principio" role="alert">{t("The rest couldn't be loaded.", "No se pudo cargar el resto.")}</p>}
        {lista?.hayMas && (
          <button type="button" className="btn btn-ghost btn-sm chat-anteriores" disabled={lista.mas === "cargando"} onClick={() => void libreta.masLista()}>
            {lista.mas === "cargando" ? t("Loading…", "Cargando…") : lista.mas === "error" ? t("Try again", "Reintentar") : t("Load more", "Cargar más")}
          </button>
        )}
      </div>
    </main>
  );
}

function Renglon({ m, hecho, onHecho, onQuitar }: { m: Mensaje; hecho: boolean; onHecho: () => void; onQuitar: () => void }) {
  const { t } = usePrefs();
  const { chat, nombreDeFila, veMensaje } = useEntorno();
  const { filas, fichas, publicos } = chat.estado;
  const c = m.conversacion_id, fila = filas.find((f) => f.conversacion_id === c);
  // Un canal público en el que no estoy se puede leer sin tenerlo en la lista.
  const canal = fichas.get(c)?.nombre ?? publicos?.find((x) => x.id === c)?.nombre;
  const donde = fila ? (fila.tipo === "canal" ? "#" : "") + nombreDeFila(fila) : canal ? "#" + canal : t("Conversation", "Conversación");
  return (
    <li className="chat-marcado">
      <button type="button" className="chat-marcado-cuerpo" onClick={() => veMensaje(c, m.id)}>
        <small className="chat-marcado-donde">{donde}</small>
        <LoQueDice m={m} />
      </button>
      <div className="chat-marcado-botones">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onHecho}>{hecho ? t("To do", "Por hacer") : t("Done", "Hecho")}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onQuitar}>{t("Remove", "Quitar")}</button>
      </div>
    </li>
  );
}

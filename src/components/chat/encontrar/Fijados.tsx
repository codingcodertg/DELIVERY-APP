"use client";

import "./encontrar.css";
import { useEffect, useRef, useState } from "react";
import type { Mensaje } from "@/lib/chat/contrato";
import { conMensaje, cuantosFijados, permisosEn, puedoFijarAqui, textoDelFallo } from "@/lib/chat/encontrar";
import { usePrefs } from "@/lib/prefs";
import { Esqueleto } from "../BarraLateral";
import { Dialogo, Fallo, Icono, useCapacidades, useEntorno, useTextoDeError } from "../Comunes";
import { LoQueDice } from "./LoQueDice";
import { libretasDe, useFijadosDe } from "./libretas";

/** «N mensajes fijados», bajo la cabecera. Está siempre que la conversación está abierta, así que es quien lee: al abrir y con la señal. */
export function TiraDeFijados({ c }: { c: string }) {
  const { t } = usePrefs();
  const { yo, chat, abre } = useEntorno();
  const { fijar: hay } = useCapacidades();
  const { fijados: libreta } = libretasDe(yo);
  const { hace } = chat;
  const { leida, fijados } = useFijadosDe(yo, c);
  useEffect(() => {
    if (!hay) return;
    const deja = hace.oyeFijados(libreta.senal);
    libreta.abre(c);
    return () => { deja(); libreta.cierra(c); };
  }, [hay, hace, libreta, c]);
  const n = conMensaje(fijados, chat.estado.quitados).length;
  if (!hay || !leida || !n) return null;
  return <button type="button" className="chat-tira-fijados" aria-haspopup="dialog" onClick={() => abre("fijados")}><Icono de="chincheta" tam={14} /> {cuantosFijados(n, t)}</button>;
}

/** La ventana con los mensajes fijados de una conversación, lo último que se fijó arriba. */
export function FijadosDeLaConversacion({ c }: { c: string }) {
  const { t } = usePrefs();
  const { yo, chat, soyAdmin, nombreDe, abre, veMensaje } = useEntorno();
  const { textoDe } = useTextoDeError();
  const { fijar: hay } = useCapacidades();
  const { fijados: libreta } = libretasDe(yo);
  const { leida, fallo, fijados } = useFijadosDe(yo, c);
  const [error, setError] = useState<string | null>(null);
  const cuerpo = useRef<HTMLDivElement>(null);
  if (!hay) return null;
  const { filas, fichas, quitados } = chat.estado;
  const puedo = puedoFijarAqui(permisosEn(filas.find((f) => f.conversacion_id === c), fichas.get(c), soyAdmin));
  const lista = conMensaje(fijados, quitados);
  const quita = async (m: Mensaje) => {
    setError(null);
    cuerpo.current?.focus({ preventScroll: true });   // el renglón desaparece con su botón: el foco se queda en la ventana
    try { await libreta.cambia(m, false); } catch (e) { setError(textoDelFallo(e, "fijar", false, t, textoDe)); }
  };
  return (
    <Dialogo titulo={t("Pinned messages", "Mensajes fijados")} onCerrar={() => abre(null)}>
      <div ref={cuerpo} tabIndex={-1} className="chat-fijados">
        <Fallo texto={error} />
        {!leida && !fallo && <Esqueleto renglones={4} />}
        {fallo && (
          <p className="chat-nota" role="alert">{t("The pinned messages couldn't be loaded.", "No se pudieron cargar los mensajes fijados.")}{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => libreta.reintenta(c)}>{t("Try again", "Reintentar")}</button></p>
        )}
        {leida && !fallo && !lista.length && <p className="chat-vacio">{t("Nothing pinned yet. Pin a message from its menu.", "Nada fijado todavía. Fija un mensaje desde su menú.")}</p>}
        <ul>
          {lista.map((f) => (
            <li key={f.mensaje_id} className="chat-marcado">
              <div className="chat-marcado-cuerpo">
                <LoQueDice m={f.mensaje} />
                <small>{t("Pinned by", "Lo fijó")} {nombreDe(f.fijado_por)}</small>
              </div>
              <div className="chat-marcado-botones">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => { abre(null); veMensaje(c, f.mensaje_id); }}>{t("Go to message", "Ir al mensaje")}</button>
                {puedo && <button type="button" className="btn btn-ghost btn-sm" onClick={() => void quita(f.mensaje)}>{t("Remove", "Quitar")}</button>}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Dialogo>
  );
}

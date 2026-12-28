"use client";

import "./noleidos.css";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { avisoDelBot } from "@/lib/chat/bot";
import type { FilaDeResumen, Mensaje } from "@/lib/chat/contrato";
import { cuerpoLlano } from "@/lib/chat/formato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { recorte } from "@/lib/chat/hilos";
import { CONVERSACIONES_DE_UNA_VEZ, aLaVista, creaNoLeidos, sinLeerEnOrden, soloEnHilos, type Entrada } from "@/lib/chat/noleidos";
import { leeRegistros } from "@/lib/chat/registros";
import { cuandoCorto, diaDe, horaDe, numeroDe, textoDelNumero } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { Esqueleto } from "../BarraLateral";
import { textoQueSeLee } from "../bot/MensajeDelBot";
import { Icono, Signo, useCapacidades, useEntorno } from "../Comunes";
import { EnLaBarra } from "../MarcoDelChat";

const LARGO_DEL_TEXTO = 400;

/** Todo lo que tengo sin leer, por conversación. Mirarlo no marca nada: solo los botones. */
export function VistaDeNoLeidos() {
  const { t } = usePrefs();
  const { chat, yo, telefono, veNoLeidos } = useEntorno();
  const { archivos } = useCapacidades();
  const { filas, resumen, quitados } = chat.estado;
  const { hace } = chat;
  const [libreta] = useState(() => creaNoLeidos(fuenteDelChat(), yo));
  const [cuantas, setCuantas] = useState(CONVERSACIONES_DE_UNA_VEZ);
  const { entradas, conArchivos } = useSyncExternalStore(libreta.oye, libreta.mira, libreta.mira);
  useEffect(() => { libreta.alDia(filas, { cuantas, archivos }); }, [libreta, filas, cuantas, archivos]);
  useEffect(() => () => libreta.para(), [libreta]);
  const rollo = useRef<HTMLDivElement>(null);
  // El botón pulsado desaparece con su grupo: el foco se queda en la lista.
  const marca = (...cs: string[]) => { for (const c of cs) hace.todoLeido(c); rollo.current?.focus({ preventScroll: true }); };

  // «Todo» es lo de esta pantalla (también lo que falta por cargar): una silenciada que no sale aquí no se marca a escondidas.
  const todas = sinLeerEnOrden(filas);
  const titulo = t("Unreads", "No leídos");
  const boton = todas.length > 0 && <button type="button" className="btn btn-ghost btn-sm chat-noleidos-todo" onClick={() => marca(...todas.map((f) => f.conversacion_id))}>{t("Mark all as read", "Marcar todo como leído")}</button>;
  return (
    <main className="chat-conv" aria-label={titulo}>
      {telefono ? (
        <EnLaBarra>
          <button type="button" className="chat-barra-boton" aria-label={t("Back to conversations", "Volver a las conversaciones")} onClick={() => veNoLeidos(false)}><Icono de="atras" tam={22} /></button>
          <span className="chat-barra-nombre"><strong>{titulo}</strong></span>
        </EnLaBarra>
      ) : <header className="chat-conv-cabeza"><h2><span className="chat-signo"><Icono de="noleido" /></span> <span>{titulo}</span></h2><p className="chat-conv-tema">{t("Everything you haven't read", "Todo lo que no has leído")}</p>{boton}</header>}
      <div ref={rollo} className="chat-rollo" tabIndex={-1}>
        {telefono && boton && <div className="chat-noleidos-arriba">{boton}</div>}
        {resumen === "cargando" && !todas.length && <Esqueleto renglones={6} />}
        {resumen === "error" && (
          <p className="chat-nota chat-principio" role="alert">{t("Your conversations couldn't be loaded.", "No se pudieron cargar tus conversaciones.")}{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void hace.resumen()}>{t("Try again", "Reintentar")}</button></p>
        )}
        {resumen === "listo" && !todas.length && <div className="chat-vacio"><p>{t("You're all caught up", "Estás al día")}</p></div>}
        {todas.slice(0, cuantas).map((f) => (
          <Grupo key={f.conversacion_id} f={f} e={entradas.get(f.conversacion_id)} conArchivos={conArchivos} quitados={quitados}
            onLeido={() => marca(f.conversacion_id)} onReintentar={() => libreta.reintenta(f.conversacion_id)} />
        ))}
        {todas.length > cuantas && <button type="button" className="btn btn-ghost btn-sm chat-anteriores" onClick={() => setCuantas((n) => n + CONVERSACIONES_DE_UNA_VEZ)}>{t("Load more", "Cargar más")}</button>}
      </div>
    </main>
  );
}

function Grupo({ f, e, conArchivos, quitados, onLeido, onReintentar }: {
  f: FilaDeResumen; e: Entrada | undefined; conArchivos: ReadonlySet<string>; quitados: ReadonlySet<string>; onLeido: () => void; onReintentar: () => void;
}) {
  const { t } = usePrefs();
  const { yo, ve, veHilos, nombreDeFila } = useEntorno();
  const { hilos } = useCapacidades();
  const c = f.conversacion_id, nombre = nombreDeFila(f), numero = numeroDe(f);
  const { mensajes, antes } = e ? aLaVista(f, e, yo, quitados) : { mensajes: [], antes: 0 };
  return (
    <section className="chat-noleidos-grupo" aria-label={nombre}>
      <div className="chat-noleidos-cabeza">
        <button type="button" className="chat-noleidos-nombre" onClick={() => ve(c)}><Signo de={f} /><span>{nombre}</span></button>
        {numero > 0 && <span className="chat-num">{textoDelNumero(numero)}</span>}
        {f.silenciado && <small>{t("Muted", "Silenciada")}</small>}
        <button type="button" className="btn btn-ghost btn-sm" aria-label={t(`Mark ${nombre} as read`, `Marcar ${nombre} como leído`)} onClick={onLeido}>{t("Mark as read", "Marcar como leído")}</button>
      </div>
      {soloEnHilos(f) ? (
        <p className="chat-nota">{t("You were mentioned in a thread.", "Te mencionaron en un hilo.")} {hilos && <button type="button" className="chat-enlace" onClick={() => veHilos(true)}>{t("See threads", "Ver los hilos")}</button>}</p>
      ) : (
        <>
          {(!e || (!e.leida && !e.fallo)) && <p className="chat-nota">{t("Loading…", "Cargando…")}</p>}
          {e?.leida && (antes !== 0 || (!e.fallo && !mensajes.length)) && (
            <p className="chat-nota">{antes === null ? t("Earlier messages.", "Mensajes anteriores.") : antes > 0 && (antes === 1 ? t("1 earlier message.", "1 mensaje anterior.") : t(`${antes} earlier messages.`, `${antes} mensajes anteriores.`))}{" "}
              <button type="button" className="chat-enlace" onClick={() => ve(c)}>{t("See everything in the conversation", "Ver todo en la conversación")}</button></p>
          )}
          <ul>{mensajes.map((m) => <li key={m.id}><Renglon m={m} archivos={conArchivos.has(m.id) || !m.cuerpo.trim()} /></li>)}</ul>
          {e?.fallo && <p className="chat-nota" role="alert">{t("The messages couldn't be loaded.", "No se pudieron cargar los mensajes.")} <button type="button" className="chat-enlace" onClick={onReintentar}>{t("Try again", "Reintentar")}</button></p>}
        </>
      )}
    </section>
  );
}

function Renglon({ m, archivos }: { m: Mensaje; archivos: boolean }) {
  const { t, lang } = usePrefs();
  const { veMensaje } = useEntorno();
  const hoy = isoInTZ(new Date()), hora = horaDe(m.creado_en, lang), fichas = leeRegistros(m.meta).length;
  const lleva = [archivos && t("Files", "Archivos"), fichas > 0 && t("Orders or routes", "Órdenes o rutas")].filter(Boolean).join(" · ");
  return (
    <button type="button" className="chat-noleido" onClick={() => veMensaje(m.conversacion_id, m.id)}>
      <span className="chat-noleido-quien"><strong>{m.autor_nombre}</strong><small><time dateTime={m.creado_en}>{diaDe(m.creado_en) === hoy ? hora : cuandoCorto(m.creado_en, hoy, lang) + ", " + hora}</time></small>{lleva && <small>{lleva}</small>}</span>
      {/* Lo de iFloor, con su frase en el idioma de quien lee (como en la conversación). */}
      {m.cuerpo.trim() && <span className="chat-noleido-texto">{recorte(avisoDelBot(m) ? textoQueSeLee(m, t) : cuerpoLlano(m), LARGO_DEL_TEXTO)}</span>}
    </button>
  );
}

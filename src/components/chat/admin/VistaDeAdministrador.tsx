"use client";

import "./admin.css";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePrefs } from "@/lib/prefs";
import { avatarColor, initials } from "@/lib/utils";
import {
  MENSAJES_POR_PAGINA, RUTA_DEL_CHAT, RUTA_DE_AJUSTES, type ConversacionParaAdmin, type MensajeParaAdmin, type Persona,
} from "@/lib/chat/contrato";
import { errorEnPalabras, filtraConversaciones, juntaMensajes, nombreDeConversacion, trozosDeTexto } from "@/lib/chat/entrada";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { AdjuntosParaAdmin } from "../archivos/AdjuntosParaAdmin";
import { useAcceso } from "./useAcceso";

/**
 * Leer cualquier conversación, sin dejar huella en ella: no marca leído, no hay cuadro de escribir ni acciones. Lo único que
 * se escribe es el rastro que deja la propia función de la base al abrir una. Por eso no se abre ninguna sola.
 */
export function VistaDeAdministrador() {
  const { t } = usePrefs();
  const acceso = useAcceso();
  if (!acceso) return <div className="chat-admin-pagina"><p className="chat-admin-nota">{t("Loading…", "Cargando…")}</p></div>;
  if (!acceso.vista_admin) {
    return (
      <div className="chat-admin-pagina">
        <div className="card chat-admin-cerrada">
          <h2>{t("The administrator view is off", "La vista de administrador está apagada")}</h2>
          <p>
            {acceso.soy_admin
              ? t("To read other people's conversations, turn it on in Settings. You also need to have the chat yourself: on the trial list, or on for everyone.",
                  "Para leer conversaciones ajenas, enciéndela en Ajustes. También tienes que tener el chat: en la lista del ensayo, o encendido para todos.")
              : t("Only an administrator can use it, from their own account.", "Solo la usa un administrador, desde su propia cuenta.")}
          </p>
          {acceso.soy_admin
            ? <Link className="btn btn-primary" href={RUTA_DE_AJUSTES}>{t("Go to Settings", "Ir a Ajustes")}</Link>
            : <Link className="btn btn-ghost" href={acceso.puedo ? RUTA_DEL_CHAT : "/home"}>{acceso.puedo ? t("Back to the chat", "Volver al chat") : t("Back to the hub", "Volver al hub")}</Link>}
        </div>
      </div>
    );
  }
  return <Lector />;
}

function Lector() {
  const { t, lang } = usePrefs();
  const local = lang === "es" ? "es-MX" : "en-US";
  const [conversaciones, setConversaciones] = useState<ConversacionParaAdmin[] | null>(null);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [falloLista, setFalloLista] = useState<unknown>(null);
  const [busqueda, setBusqueda] = useState("");
  const [abierta, setAbierta] = useState<ConversacionParaAdmin | null>(null);
  const [mensajes, setMensajes] = useState<MensajeParaAdmin[]>([]);
  const [hayMas, setHayMas] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [fallo, setFallo] = useState<unknown>(null);
  /** La última petición: una respuesta que llega tarde, de otra conversación, no se pinta. */
  const turno = useRef(0);
  const rollo = useRef<HTMLDivElement>(null);
  /** Alto que había antes de añadir los anteriores, para no perder el sitio; `null` = ir al final. */
  const altoAntes = useRef<number | null>(null);

  const caja = useRef<HTMLDivElement>(null);
  // Ocupa lo que queda de pantalla debajo de la barra, mida lo que mida.
  useEffect(() => {
    const mide = () => { const el = caja.current; if (el) el.style.setProperty("--chat-admin-arriba", `${Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY))}px`); };
    mide();
    window.addEventListener("resize", mide);
    return () => window.removeEventListener("resize", mide);
  }, []);

  const cargaLista = useCallback(() => {
    setFalloLista(null);
    Promise.all([fuenteDelChat().admin.conversaciones(), fuenteDelChat().personas()])
      .then(([cs, ps]) => { setPersonas(ps); setConversaciones(cs); }, setFalloLista);
  }, []);
  useEffect(() => { cargaLista(); }, [cargaLista]);

  const pide = async (c: ConversacionParaAdmin, antes?: number) => {
    const mio = ++turno.current;
    setCargando(true);
    setFallo(null);
    altoAntes.current = antes === undefined ? null : rollo.current?.scrollHeight ?? null;
    try {
      const pagina = await fuenteDelChat().admin.mensajes(c.conversacion_id, { antes, limite: MENSAJES_POR_PAGINA });
      if (mio !== turno.current) return;
      setMensajes((l) => juntaMensajes(antes === undefined ? [] : l, pagina));
      setHayMas(pagina.length >= MENSAJES_POR_PAGINA);
    } catch (e) {
      if (mio === turno.current) setFallo(e);
    } finally {
      if (mio === turno.current) setCargando(false);
    }
  };
  const abre = (c: ConversacionParaAdmin) => { setAbierta(c); setMensajes([]); setHayMas(false); void pide(c); };
  const cierra = () => { turno.current++; setAbierta(null); setMensajes([]); setHayMas(false); setCargando(false); setFallo(null); };

  useEffect(() => {
    const el = rollo.current;
    if (!el || !mensajes.length) return;
    el.scrollTop = altoAntes.current === null ? el.scrollHeight : el.scrollTop + (el.scrollHeight - altoAntes.current);
  }, [mensajes]);

  const nombres = useMemo(() => new Map(personas.map((p) => [p.id, p.full_name])), [personas]);
  const visibles = useMemo(() => filtraConversaciones(conversaciones ?? [], busqueda, nombres), [conversaciones, busqueda, nombres]);
  const nombreDe = (c: ConversacionParaAdmin) => nombreDeConversacion(c, null, nombres, t);
  const tipoDe = (c: ConversacionParaAdmin) =>
    c.tipo === "canal" ? (c.privado ? t("Private channel", "Canal privado") : t("Public channel", "Canal público"))
      : c.tipo === "grupo" ? t("Group message", "Mensaje de grupo") : t("Direct message", "Mensaje directo");
  const cuantos = (n: number) => (n === 1 ? t("1 message", "1 mensaje") : t(`${n} messages`, `${n} mensajes`));
  const fecha = (iso: string) => new Date(iso).toLocaleDateString(local, { year: "numeric", month: "short", day: "numeric" });
  const hora = (iso: string) => new Date(iso).toLocaleTimeString(local, { hour: "numeric", minute: "2-digit" });

  return (
    <div ref={caja} className="chat-admin-vista" data-abierta={abierta ? "si" : "no"}>
      <p className="chat-admin-franja" role="note">
        {t("Administrator view · read only · doesn't count as read · a record is kept that you opened it",
          "Vista de administrador · solo lectura · no cuenta como leído · queda registrado que la abriste")}
      </p>
      <nav className="chat-admin-lista" aria-label={t("All conversations", "Todas las conversaciones")}>
        <div className="chat-admin-lista-cabeza">
          <h2>{t("All conversations", "Todas las conversaciones")}{conversaciones && <span className="count-tag">{visibles.length}</span>}</h2>
          <input type="search" value={busqueda} aria-label={t("Search by person or channel", "Buscar por persona o canal")} placeholder={t("Person or channel", "Persona o canal")} onChange={(e) => setBusqueda(e.target.value)} />
        </div>
        <div className="chat-admin-lista-rollo">
          {falloLista !== null && <p className="chat-admin-error" role="alert">{errorEnPalabras(falloLista, t)} <button type="button" className="btn btn-ghost btn-sm" onClick={cargaLista}>{t("Try again", "Reintentar")}</button></p>}
          {falloLista === null && conversaciones === null && <p className="chat-admin-nota">{t("Loading…", "Cargando…")}</p>}
          {conversaciones !== null && visibles.length === 0 && <p className="chat-admin-nota">{busqueda.trim() ? t("Nothing matches.", "Nada coincide.") : t("There are no conversations.", "No hay conversaciones.")}</p>}
          {visibles.map((c) => (
            <button key={c.conversacion_id} type="button" className="chat-admin-conversacion" aria-current={abierta?.conversacion_id === c.conversacion_id} onClick={() => abre(c)}>
              <span className="chat-admin-conversacion-nombre">{nombreDe(c)}</span>
              <small>{tipoDe(c)}{c.soy_miembro && <> · {t("you're a member", "eres miembro")}</>}</small>
              <small>{cuantos(c.mensajes)}{c.ultimo_en && <> · {fecha(c.ultimo_en)}</>}</small>
            </button>
          ))}
        </div>
      </nav>
      <section className="chat-admin-conversa" aria-label={abierta ? nombreDe(abierta) : t("Conversation", "Conversación")}>
        {!abierta ? <p className="chat-admin-elige">{t("Choose a conversation to read it.", "Elige una conversación para leerla.")}</p> : (
          <>
            <header className="chat-admin-conversa-cabeza">
              <button type="button" className="btn btn-ghost btn-sm chat-admin-atras" onClick={cierra}>← {t("Back", "Atrás")}</button>
              <h2>{nombreDe(abierta)}</h2>
              <small>{tipoDe(abierta)}</small>
            </header>
            <AdjuntosParaAdmin conversacionId={abierta.conversacion_id} fuente={fuenteDelChat()} nombreDe={(id) => nombres.get(id)} />
            <div ref={rollo} className="chat-admin-rollo" tabIndex={0}>
              {hayMas && <button type="button" className="btn btn-ghost btn-sm chat-admin-anteriores" disabled={cargando} onClick={() => void pide(abierta, mensajes[0]?.seq)}>{t("Show earlier messages", "Ver mensajes anteriores")}</button>}
              {fallo !== null && <p className="chat-admin-error" role="alert">{errorEnPalabras(fallo, t)} {mensajes.length === 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => void pide(abierta)}>{t("Try again", "Reintentar")}</button>}</p>}
              {cargando && <p className="chat-admin-nota" role="status">{t("Loading…", "Cargando…")}</p>}
              {!cargando && fallo === null && mensajes.length === 0 && <p className="chat-admin-nota">{t("There are no messages here.", "Aquí no hay mensajes.")}</p>}
              {mensajes.map((m, i) => {
                const dia = fecha(m.creado_en);
                return (
                  <Fragment key={m.id}>
                    {(i === 0 || fecha(mensajes[i - 1].creado_en) !== dia) && <div className="chat-admin-dia"><span>{dia}</span></div>}
                    <article className={"chat-admin-mensaje" + (m.borrado_en ? " borrado" : "")}>
                      <span aria-hidden className="chat-admin-foto" style={{ background: avatarColor(m.autor_nombre) }}>{initials(m.autor_nombre)}</span>
                      <div>
                        <div className="chat-admin-autor">
                          <strong>{m.autor_nombre}</strong> <time dateTime={m.creado_en}>{hora(m.creado_en)}</time>
                          {m.borrado_en && <span className="chat-admin-borrado">{t("deleted", "borrado")} · {fecha(m.borrado_en)} {hora(m.borrado_en)}</span>}
                        </div>
                        <p className="chat-admin-texto">
                          {trozosDeTexto(m.cuerpo).map((x, j) => (x.enlace ? <a key={j} href={x.enlace} target="_blank" rel="noopener noreferrer">{x.texto}</a> : <Fragment key={j}>{x.texto}</Fragment>))}
                          {m.editado_en && <small> {m.versiones === 1 ? t("(edited · 1 version)", "(editado · 1 versión)") : t(`(edited · ${m.versiones} versions)`, `(editado · ${m.versiones} versiones)`)}</small>}
                        </p>
                      </div>
                    </article>
                  </Fragment>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

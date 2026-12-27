"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Persona } from "@/lib/chat/contrato";
import { cuantasRespuestas } from "@/lib/chat/hilos";
import { etiquetaDeDia, renglones, textoDeError } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { Esqueleto } from "./BarraLateral";
import { Icono, Menu, useEntorno, useTextoDeError } from "./Comunes";
import { CuadroDeEscribir, useDeshacer, type Borrador } from "./CuadroDeEscribir";
import { Edicion, MensajeEnLista, Saliendo, teclasDeLista, useAcciones, type Permisos } from "./Mensaje";

const CERCA_DEL_FINAL = 48;

/**
 * Un hilo: el mensaje que lo abre, sus respuestas y su propio cuadro de escribir. A la derecha en la computadora (Esc lo
 * cierra) y a pantalla completa en el teléfono. Se monta de nuevo con cada hilo (`key`).
 */
export function PanelDelHilo({ c, raiz: raizId, nombre, esCanal, candidatos, permisos, resalta, borrador, onBorrador }: {
  c: string; raiz: string; nombre: string; esCanal: boolean; candidatos: readonly Persona[]; permisos: Permisos;
  /** Una respuesta a la que se llegó por su dirección. */
  resalta: string | null;
  borrador: () => Borrador; onBorrador: (b: Borrador) => void;
}) {
  const { t, lang } = usePrefs();
  const { chat, yo, telefono, cierraHilo, avisa } = useEntorno();
  const { textoDe } = useTextoDeError();
  const { estado, hace, reciente } = chat;
  const a = useAcciones(c, permisos, true);
  const { vuelta, aviso } = useDeshacer(borrador, onBorrador);
  const region = useRef<HTMLElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const pegado = useRef(true);
  const previo = useRef<number | null>(null);
  const h = estado.abiertos.get(raizId);
  const lista = h?.carga === "lista";
  const raiz = h?.raiz ?? null;
  const respuestas = h?.respuestas, pendientes = h?.pendientes;
  const sigo = !!estado.misHilos?.some((x) => x.raiz_id === raizId);
  const hoy = isoInTZ(new Date());

  const mira = useCallback(() => {
    const el = caja.current;
    if (!el) return;
    pegado.current = el.scrollHeight - el.scrollTop - el.clientHeight < CERCA_DEL_FINAL;
    hace.ponHiloAlFinal(pegado.current);
  }, [hace]);
  // Al entrar, en la raya «Nuevas» o al final; después, al final si ya se estaba ahí o si lo escribí yo.
  useLayoutEffect(() => {
    const el = caja.current;
    if (!el || !lista) return;
    const van = pendientes?.length ?? 0;
    if (previo.current === null) {
      const marca = el.querySelector<HTMLElement>("[data-nuevos]");
      el.scrollTop = marca ? marca.offsetTop - el.clientHeight / 4 : el.scrollHeight;
    } else if (pegado.current || van > previo.current) el.scrollTop = el.scrollHeight;
    previo.current = van;
    mira();
  }, [lista, respuestas, pendientes, mira]);
  useEffect(() => () => hace.ponHiloAlFinal(false), [hace]);
  useEffect(() => {
    const el = caja.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(() => { if (pegado.current) el.scrollTop = el.scrollHeight; });
    o.observe(el);
    if (el.firstElementChild) o.observe(el.firstElementChild);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    if (!resalta || !lista) return;
    const el = caja.current?.querySelector<HTMLElement>(`[data-mensaje="${CSS.escape(resalta)}"]`);
    if (el) { el.scrollIntoView({ block: "center" }); mira(); }
  }, [resalta, lista, mira]);

  // Esc cierra el panel esté donde esté el foco; lo que se abre encima (diálogos, menús, la lista de @) se queda con el suyo.
  const cierra = useRef(cierraHilo);
  useEffect(() => { cierra.current = cierraHilo; });
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      // Con un mensaje a medio editar no se cierra: se perdería el cambio.
      if (e.key === "Escape" && !e.shiftKey && !e.defaultPrevented && !(e.target as Element | null)?.closest?.(".editando")) cierra.current();
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, []);
  // El foco entra en el panel (en el cuadro, si lo hay). Al cerrar, si se queda en el aire, vuelve a donde estaba o, si eso ya
  // no se ve (un botón que solo sale al pasar por encima), al mensaje del hilo. Se mira al pintar: luego el cuadro ya lo tomó.
  const [antes] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));
  useEffect(() => {
    const el = region.current;
    if (el && !el.contains(document.activeElement)) el.focus();
    return () => {
      const enElAire = () => !document.activeElement || document.activeElement === document.body;
      if (enElAire() && antes?.isConnected) antes.focus();
      if (enElAire()) document.querySelector<HTMLElement>(`[data-mensaje="${CSS.escape(raizId)}"]`)?.focus({ preventScroll: true });
    };
  }, [antes, raizId]);

  const sigue = () => { hace.seguirHilo(raizId, !sigo).then(() => avisa(sigo ? t("You no longer follow this thread", "Ya no sigues este hilo") : t("You follow this thread", "Sigues este hilo")), (e: unknown) => avisa(textoDe(e))); };
  const todos = [...(raiz ? [raiz] : []), ...(respuestas ?? [])];
  const editado = a.editando ? todos.find((m) => m.id === a.editando) : undefined;
  const cuantas = respuestas?.length ?? 0;
  const nada = lista && !raiz && cuantas === 0;

  return (
    <section ref={region} className="chat-panel-hilo" aria-label={t(`Thread in ${nombre}`, `Hilo en ${nombre}`)} tabIndex={-1}>
      <header className="chat-panel-hilo-cabeza">
        {telefono ? <p className="chat-nota">{sigo ? t("You follow this thread", "Sigues este hilo") : t("You don't follow this thread", "No sigues este hilo")}</p>
          : <h2><span>{t("Thread", "Hilo")}</span> <small title={nombre}>{nombre}</small></h2>}
        {!nada && permisos.soyMiembro && (
          <Menu etiqueta={t("Thread options", "Opciones del hilo")} icono="puntos">
            {(cierraMenu) => (
              <button type="button" role="menuitem" onClick={() => { cierraMenu(); sigue(); }}>{sigo ? t("Unfollow this thread", "Dejar de seguir este hilo") : t("Follow this thread", "Seguir este hilo")}</button>
            )}
          </Menu>
        )}
        {!telefono && <button type="button" className="chat-icono" aria-label={t("Close the thread", "Cerrar el hilo")} title={t("Close the thread", "Cerrar el hilo") + " (Esc)"} onClick={cierraHilo}><Icono de="cerrar" /></button>}
      </header>

      <div ref={caja} className="chat-rollo" onScroll={mira} onKeyDown={(e) => teclasDeLista(e, caja.current, (id) => todos.find((m) => m.id === id), a.abreHoja)}>
        <div>
          {nada && <p className="chat-vacio">{t("This thread is no longer here.", "Este hilo ya no está aquí.")}</p>}
          <ol className="chat-lista" aria-label={t("Thread messages", "Mensajes del hilo")}>
            {raiz && (editado?.id === raiz.id ? <Edicion m={raiz} candidatos={candidatos} onCerrar={a.dejaDeEditar} />
              : <MensajeEnLista m={raiz} cabeza resaltado={false} conTab={cuantas === 0} a={a} enHilo />)}
            {lista && !raiz && !nada && (
              <li className="chat-mensaje cabeza chat-borrado"><span aria-hidden className="chat-borrado-hueco"><Icono de="borrar" tam={16} /></span><p className="chat-nota">{t("This message was deleted", "Este mensaje se borró")}</p></li>
            )}
            {cuantas > 0 && <li className="chat-cuantas"><span>{cuantasRespuestas(cuantas, t)}</span></li>}
            {renglones(respuestas ?? [], { raya: h?.raya ?? null, yo }).map((r, i) => {
              // El primer día solo se dice si no es el del mensaje que abre el hilo: ya va en la hora de arriba.
              if (r.clase === "dia") return i === 0 && r.dia === (raiz ? isoInTZ(new Date(raiz.creado_en)) : hoy) ? null : <li key={r.clave} className="chat-dia"><span>{etiquetaDeDia(r.dia, hoy, lang)}</span></li>;
              if (r.clase === "nuevos") return <li key={r.clave} className="chat-nuevos" data-nuevos><span>{t("New", "Nuevas")}</span></li>;
              if (r.clase === "borrado") return null;
              if (editado?.id === r.mensaje.id) return <Edicion key={r.clave} m={r.mensaje} candidatos={candidatos} onCerrar={a.dejaDeEditar} />;
              return <MensajeEnLista key={r.clave} m={r.mensaje} cabeza={r.cabeza} resaltado={resalta === r.mensaje.id} conTab={r.mensaje === respuestas?.at(-1)} a={a} enHilo />;
            })}
            {pendientes?.map((p) => <Saliendo key={p.id} p={p} />)}
          </ol>
          {(!h || h.carga === "cargando") && <Esqueleto renglones={3} />}
          {h?.carga === "error" && (
            <div className="chat-centro" role="alert">
              <p>{textoDeError(h.codigo ?? "sin-conexion", t)}</p>
              <button type="button" className="btn btn-primary" onClick={() => void hace.abrirHilo(c, raizId)}>{t("Try again", "Reintentar")}</button>
            </div>
          )}
          {lista && raiz && cuantas === 0 && !pendientes?.length && <p className="chat-nota chat-principio">{t("No replies yet.", "Todavía no hay respuestas.")}</p>}
        </div>
      </div>

      {reciente?.hilo === raizId && permisos.puedoResponder && aviso}
      {permisos.puedoResponder && !nada && (
        <CuadroDeEscribir key={vuelta} c={c} inicial={borrador()} onCambia={onBorrador} candidatos={candidatos} etiqueta={t("Reply in the thread", "Responder en el hilo")}
          casilla={!permisos.puedoPublicar ? undefined : esCanal ? t("Also send to the channel", "Enviar también al canal") : t("Also send to the conversation", "Enviar también a la conversación")}
          onEnviar={(e) => hace.enviar(c, e.texto, e.menciones, { hilo_de: raizId, tambien_al_canal: e.tambien, ...(e.adjuntos.length ? { adjuntos: e.adjuntos } : {}) })} />
      )}
      {a.ventanas}
    </section>
  );
}

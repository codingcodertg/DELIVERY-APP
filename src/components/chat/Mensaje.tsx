"use client";

import { memo, useCallback, useRef, useState } from "react";
import { LARGO_MAXIMO_DE_MENSAJE, type Mensaje, type Persona, type ResumenDeHilo } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { cuantasNuevas, cuantasRespuestas, enLineaPrincipal, raizDe } from "@/lib/chat/hilos";
import { avisoDelBot, esDelBot, masOrdenes } from "@/lib/chat/bot";
import { conFormato, metaDelEnvio } from "@/lib/chat/meta";
import { leeRegistros, textoVisible } from "@/lib/chat/registros";
import { horaDe, mencionesDelTexto, textoDeError, troceaCuerpo, ultimaRespuesta } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { CampoConMenciones, largoDe, type Borrador } from "./CuadroDeEscribir";
import { Dialogo, Fallo, Foto, Icono, Pregunta, useCapacidades, useCorre, useEntorno, useTextoDeError } from "./Comunes";
import { FotoDelBot, MarcaDeBot, ResumenDelBot, textoQueSeLee } from "./bot/MensajeDelBot";
import type { Pendiente } from "./estado/reductor";
import { TextoConFormato } from "./formato/TextoConFormato";
import { HUECOS } from "./HuecosDeLaParte2";
import { FilaDeReacciones, QuienReacciono, ReaccionesRapidas, SelectorDeEmoji } from "./Reacciones";
import { MarcasDeEncontrar, useAccionesDeEncontrar } from "./encontrar/acciones";
import { DeDondeViene } from "./reenviar/DeDondeViene";
import { Reenviar, sePuedeReenviar } from "./reenviar/Reenviar";
import { TarjetasDelMensaje } from "./registros/TarjetasDelMensaje";
import { SinTarjeta, TarjetaDeReporte } from "./reportes/TarjetaDeReporte";
import { useReportes } from "./reportes/useReportes";
import { alGuardarLaEdicion } from "./registros/vista-de-registros";

/** Un mensaje y lo que se puede hacer con él. Lo usan la conversación y el panel de un hilo, para que sean el mismo. */

const MANTENER_PULSADO_MS = 450;

/** Lo que esta conversación me deja hacer. La base decide de verdad; aquí se quita lo que iba a decir que no. */
export interface Permisos {
  archivada: boolean; puedoPublicar: boolean; soyMiembro: boolean;
  /** Responder en un hilo: también en un canal de anuncios. */
  puedoResponder: boolean;
}

/** ¿Puedo editarlo? Lo miran el botón «Editar» y la flecha arriba. */
export const puedoEditar = (m: Mensaje, yo: string, p: Permisos): boolean =>
  m.autor_id === yo && m.tipo === "normal" && p.soyMiembro && !p.archivada && (p.puedoPublicar || !enLineaPrincipal(m));
/** El último que puedo editar de estos, que van del más viejo al más nuevo. */
export const ultimoEditable = (de: readonly Mensaje[], yo: string, p: Permisos): Mensaje | undefined => de.filter((m) => puedoEditar(m, yo, p)).at(-1);

/** Las acciones de un mensaje, con sus ventanas (la hoja, el selector de emoji y la pregunta de borrar). */
export function useAcciones(c: string, p: Permisos, enHilo: boolean) {
  const { t } = usePrefs();
  const { chat, yo, soyAdmin, avisa, abreHilo } = useEntorno();
  const { textoDe } = useTextoDeError();
  const hay = useCapacidades();
  const { hace } = chat;
  const deReportes = useReportes()?.canal === c;   // lo que se dice en ese canal no se reenvía a otro (476)
  const [editando, setEditando] = useState<string | null>(null);
  const [hoja, setHoja] = useState<Mensaje | null>(null);
  const [borrando, setBorrando] = useState<Mensaje | null>(null);
  const [eligiendo, setEligiendo] = useState<Mensaje | null>(null);
  const deEncontrar = useAccionesDeEncontrar(c, p);   // fase 3 (1B): fijar y guardar para después
  const [reenviando, setReenviando] = useState<Mensaje | null>(null);

  const reacciono = hay.reacciones && p.soyMiembro && !p.archivada;
  const reacciona = (m: Mensaje, emoji: string) => { hace.reaccionar(m, emoji).catch((e: unknown) => avisa(textoDe(e))); };
  const copia = async (m: Mensaje) => {
    try { await navigator.clipboard.writeText(textoQueSeLee(m, t)); avisa(t("Text copied", "Texto copiado")); }
    catch { avisa(t("The text couldn't be copied.", "No se pudo copiar el texto.")); }
  };
  const noLeido = async (m: Mensaje) => {
    try { await hace.noLeidoDesde(m); avisa(t("Marked as unread", "Marcado como no leído")); } catch (e) { avisa(textoDe(e)); }
  };
  const acciones = (m: Mensaje) => {
    const conHilo = !enHilo && hay.hilos && (p.puedoResponder || chat.estado.hilos.has(raizDe(m)));
    return [
      ...(conHilo ? [{ clave: "hilo", icono: "hilo" as const, texto: p.puedoResponder ? t("Reply in thread", "Responder en hilo") : t("See thread", "Ver el hilo"), hace: () => abreHilo(raizDe(m)) }] : []),
      ...(textoVisible(m) ? [{ clave: "copiar", icono: "copiar" as const, texto: t("Copy text", "Copiar texto"), hace: () => void copia(m) }] : []),
      ...(sePuedeReenviar(m) && !deReportes ? [{ clave: "reenviar", icono: "reenviar" as const, texto: t("Forward", "Reenviar"), hace: () => setReenviando(m) }] : []),
      ...deEncontrar(m),
      ...(!enHilo && m.autor_id !== yo && p.soyMiembro ? [{ clave: "noleido", icono: "noleido" as const, texto: t("Mark as unread from here", "Marcar como no leído desde aquí"), hace: () => void noLeido(m) }] : []),
      ...(puedoEditar(m, yo, p) ? [{ clave: "editar", icono: "editar" as const, texto: t("Edit", "Editar"), hace: () => setEditando(m.id) }] : []),
      // La tarjeta de un reporte no se borra: es desde donde se anula o se le liga la orden (476).
      ...((m.autor_id === yo || soyAdmin) && p.soyMiembro && !p.archivada && avisoDelBot(m)?.aviso !== "reporte" ? [{ clave: "borrar", icono: "borrar" as const, texto: t("Delete", "Borrar"), hace: () => setBorrando(m) }] : []),
    ];
  };
  const ventanas = (
    <>
      {hoja && (
        <Dialogo titulo={t("Message actions", "Acciones del mensaje")} onCerrar={() => setHoja(null)} clase="hoja">
          <p className="chat-hoja-texto">{(avisoDelBot(hoja) ? textoQueSeLee(hoja, t) : hoja.cuerpo).slice(0, 140)}</p>
          {reacciono && <ReaccionesRapidas m={hoja} enHoja onReaccionar={(e) => { setHoja(null); reacciona(hoja, e); }} onMas={() => { setHoja(null); setEligiendo(hoja); }} />}
          {hay.reacciones && <QuienReacciono m={hoja} />}
          {acciones(hoja).map((a, i) => (
            <button key={a.clave} type="button" data-foco={i === 0 ? "" : undefined} className={"chat-hoja-accion" + (a.clave === "borrar" ? " peligro" : "")} onClick={() => { setHoja(null); a.hace(); }}><Icono de={a.icono} /> {a.texto}</button>
          ))}
        </Dialogo>
      )}
      {reenviando && <Reenviar m={reenviando} onCerrar={() => setReenviando(null)} />}
      {eligiendo && <SelectorDeEmoji m={eligiendo} onCerrar={() => setEligiendo(null)} onReaccionar={(e) => reacciona(eligiendo, e)} />}
      {borrando && (
        <Pregunta titulo={t("Delete this message?", "¿Borrar este mensaje?")} si={t("Delete", "Borrar")} onCerrar={() => setBorrando(null)} onSi={() => hace.borrar(c, borrando.id)}
          texto={t("It disappears for everyone in the conversation. This can't be undone.", "Desaparece para todos los de la conversación. No se puede deshacer.")} />
      )}
    </>
  );
  /** La flecha arriba del cuadro. Con otra edición ya abierta a la vista no se toca: se perdería lo escrito en ella. */
  const editaUltimo = (de: readonly Mensaje[]) => {
    if (de.some((m) => m.id === editando)) return;
    const m = ultimoEditable(de, yo, p);
    if (m) setEditando(m.id);
  };
  const dejaDeEditar = useCallback(() => setEditando(null), []);
  return { acciones, reacciono, reacciona, ventanas, editando, editaUltimo, dejaDeEditar, abreHoja: setHoja, abreSelector: setEligiendo };
}
export type Acciones = ReturnType<typeof useAcciones>;

/** Con las flechas se va de un mensaje a otro y Enter abre sus acciones: un solo alto con Tab en toda la lista. */
export function teclasDeLista(e: React.KeyboardEvent, caja: HTMLElement | null, busca: (id: string) => Mensaje | undefined, abre: (m: Mensaje) => void) {
  const aqui = e.target as HTMLElement;
  if (!aqui.dataset.mensaje) return;
  if (e.key === "Enter") { const m = busca(aqui.dataset.mensaje); if (m) { e.preventDefault(); abre(m); } return; }
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
  e.preventDefault();
  const todos = [...(caja?.querySelectorAll<HTMLElement>("[data-mensaje]") ?? [])];
  todos[todos.indexOf(aqui) + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
}

export function MensajeEnLista({ m, cabeza, resaltado, conTab, a, enHilo = false }: {
  m: Mensaje; cabeza: boolean; resaltado: boolean;
  /** El que recibe el foco con Tab. */
  conTab: boolean; a: Acciones; enHilo?: boolean;
}) {
  const { t, lang } = usePrefs();
  const { chat, yo, nombreDe, abreHilo } = useEntorno();
  const hay = useCapacidades();
  const dedo = useRef<Dedo>({ x: 0, y: 0 });
  const persona = m.autor_id ? chat.estado.personas.get(m.autor_id) : undefined;
  const adjuntos = chat.estado.adjuntos.get(m.id);
  const pie = hay.hilos && !enHilo && !m.hilo_de ? chat.estado.hilos.get(m.id) : undefined;
  const { AdjuntosDelMensaje } = HUECOS;
  const editado = m.editado_en ? t("(edited)", "(editado)") : null;
  const delBot = esDelBot(m), aviso = avisoDelBot(m), registros = leeRegistros(m.meta);
  const texto = textoQueSeLee(m, t);
  return (
    <li data-mensaje={m.id} tabIndex={conTab ? 0 : -1}
      className={"chat-mensaje" + (cabeza ? " cabeza" : "") + (m.menciones.includes(yo) ? " para-mi" : "") + (resaltado ? " resaltado" : "")}
      {...alMantener(dedo.current, () => a.abreHoja(m))}>
      {cabeza ? delBot ? <FotoDelBot /> : <Foto nombre={m.autor_nombre} url={persona?.avatar_url} /> : <time className="chat-mensaje-hora" dateTime={m.creado_en}>{horaDe(m.creado_en, lang)}</time>}
      <div className="chat-mensaje-cuerpo">
        {cabeza && <p className="chat-mensaje-autor"><strong>{m.autor_nombre}</strong> {delBot && <MarcaDeBot />} <time dateTime={m.creado_en}>{horaDe(m.creado_en, lang)}</time></p>}
        {hay.hilos && m.hilo_de && (enHilo
          ? m.tambien_al_canal && <p className="chat-de-hilo">{t("Also sent to the conversation", "Enviado también a la conversación")}</p>
          : <button type="button" tabIndex={-1} className="chat-de-hilo" onClick={() => abreHilo(m.hilo_de!)}><Icono de="hilo" tam={14} /> {t("Replied in a thread", "Respondió en un hilo")}</button>)}
        <MarcasDeEncontrar m={m} />
        <DeDondeViene m={m} />
        {(texto || editado) && <Texto cuerpo={texto} menciones={m.menciones} yo={yo} nombreDe={nombreDe} editado={editado} formato={conFormato(m.meta)} />}
        {!!adjuntos?.length && <AdjuntosDelMensaje hay={hay.archivos} mensajeId={m.id} adjuntos={adjuntos} fuente={fuenteDelChat()} />}
        <ResumenDelBot a={aviso} />
        {aviso?.aviso === "reporte" && <TarjetaDeReporte id={aviso.reporte} v={aviso.v} />}
        <SinTarjeta m={m} />
        <TarjetasDelMensaje registros={registros} delBot={delBot} mas={masOrdenes(aviso, registros, t)} />
        {hay.reacciones && <FilaDeReacciones m={m} puedo={a.reacciono} onReaccionar={(e) => a.reacciona(m, e)} onMas={() => a.abreSelector(m)} />}
        {pie && <PieDelHilo h={pie} />}
      </div>
      <div className="chat-acciones">
        {a.reacciono && (enHilo
          ? <button type="button" tabIndex={-1} className="chat-icono" aria-label={t("React", "Reaccionar")} title={t("React", "Reaccionar")} onClick={() => a.abreSelector(m)}><Icono de="carita" tam={16} /></button>
          : <ReaccionesRapidas m={m} onReaccionar={(e) => a.reacciona(m, e)} onMas={() => a.abreSelector(m)} />)}
        {a.acciones(m).map((x) => (
          <button key={x.clave} type="button" tabIndex={-1} className={"chat-icono" + (x.clave === "borrar" ? " peligro" : "")} aria-label={x.texto} title={x.texto} onClick={x.hace}><Icono de={x.icono} tam={16} /></button>
        ))}
      </div>
    </li>
  );
}

/** Bajo el mensaje que abre un hilo: quién respondió, cuántas y cuándo la última. Con respuestas nuevas para mí, resaltado. */
export function PieDelHilo({ h }: { h: ResumenDeHilo }) {
  const { t, lang } = usePrefs();
  const { chat, nombreDe, abreHilo } = useEntorno();
  const nuevas = chat.estado.misHilos?.find((x) => x.raiz_id === h.raiz_id)?.nuevas ?? 0;
  return (
    <button type="button" className={"chat-pie-hilo" + (nuevas > 0 ? " nuevo" : "")} onClick={() => abreHilo(h.raiz_id)}>
      <span className="chat-pie-hilo-fotos">{h.autores.map((id) => <Foto key={id} nombre={nombreDe(id)} url={chat.estado.personas.get(id)?.avatar_url} clase="chica" />)}</span>
      <strong>{cuantasRespuestas(h.respuestas, t)}</strong>
      {nuevas > 0 && <span className="chat-num">{cuantasNuevas(nuevas, t)}</span>}
      {h.ultima_en && <small>{ultimaRespuesta(h.ultima_en, isoInTZ(new Date()), lang)}</small>}
    </button>
  );
}

/**
 * Se abrió algo con el dedo aún puesto: al soltarlo llegan un «mousedown» y un clic a lo que quedó debajo, un botón o el velo
 * que cierra lo recién abierto. Se tragan esos, no los de otro toque.
 */
export function tragaElClic(w: Pick<Window, "addEventListener" | "removeEventListener"> = window) {
  const captura = { capture: true };
  const quita = () => { w.removeEventListener("mousedown", para, captura); w.removeEventListener("click", traga, captura); w.removeEventListener("pointerdown", quita, captura); };
  const para = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
  const traga = (e: Event) => { para(e); quita(); };
  w.addEventListener("mousedown", para, captura);
  w.addEventListener("click", traga, captura);
  w.addEventListener("pointerdown", quita, captura);
}

/** Mantener pulsado con el dedo abre las acciones; moverlo (rodar) lo cancela. Con ratón no hace nada. */
export interface Dedo { reloj?: ReturnType<typeof setTimeout>; x: number; y: number }
export function alMantener(d: Dedo, abre: () => void) {
  const suelta = () => clearTimeout(d.reloj);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      // Un enlace o un botón del mensaje hacen lo suyo; la ficha de una orden o de una ruta no: en un mensaje que es solo la ficha
      // no quedaría dónde mantener pulsado. El toque corto la abre; mantener abre las acciones (y el clic de soltar se traga).
      const boton = (e.target as HTMLElement).closest("a, button");
      if (e.pointerType !== "touch" || (boton && !boton.matches("[data-ficha]"))) return;
      d.x = e.clientX; d.y = e.clientY;
      suelta();
      d.reloj = setTimeout(() => { tragaElClic(); abre(); }, MANTENER_PULSADO_MS);
    },
    onPointerMove: (e: React.PointerEvent) => { if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 10) suelta(); },
    onPointerUp: suelta, onPointerCancel: suelta, onPointerLeave: suelta,
  };
}

/** El texto de un mensaje: SIEMPRE nodos de texto; solo una dirección http(s) se vuelve enlace. */
const Texto = memo(function Texto({ cuerpo, menciones, yo, nombreDe, editado, formato }: { cuerpo: string; menciones: readonly string[]; yo: string; nombreDe: (id: string) => string; editado: string | null; /** Nació con formato. Si no, sus asteriscos se ven. */ formato: boolean }) {
  if (formato) return <TextoConFormato cuerpo={cuerpo} menciones={menciones} yo={yo} nombreDe={nombreDe} editado={editado} />;
  return (
    <p className="chat-texto">
      {troceaCuerpo(cuerpo, menciones.map((id) => ({ id, nombre: nombreDe(id) })), yo).map((x, i) => (
        x.clase === "enlace" ? <a key={i} href={x.href} target="_blank" rel="noopener noreferrer">{x.texto}</a>
          : x.clase === "mencion" ? <span key={i} className={"chat-mencion" + (x.yo ? " yo" : "")}>{x.texto}</span> : x.texto
      ))}
      {editado && <small> {editado}</small>}
    </p>
  );
});

/** Un mensaje mío que va saliendo (gris) o que no salió. */
export function Saliendo({ p }: { p: Pendiente }) {
  const { t } = usePrefs();
  const { chat, yo, nombreDe } = useEntorno();
  const nombre = nombreDe(yo);
  const meta = metaDelEnvio(p), texto = textoVisible({ cuerpo: p.cuerpo, meta });
  return (
    <li className={"chat-mensaje cabeza " + (p.estado === "fallo" ? "fallido" : "saliendo")}>
      <Foto nombre={nombre} url={chat.estado.personas.get(yo)?.avatar_url} />
      <div className="chat-mensaje-cuerpo">
        <p className="chat-mensaje-autor"><strong>{nombre}</strong> {p.estado === "enviando" && <span className="chat-nota">{t("Sending…", "Enviando…")}</span>}</p>
        {texto && <Texto cuerpo={texto} menciones={p.menciones} yo={yo} nombreDe={nombreDe} editado={null} formato={conFormato(metaDelEnvio(p))} />}
        {!!p.adjuntos?.length && <p className="chat-nota">{p.adjuntos.length === 1 ? p.adjuntos[0].nombre : t(`${p.adjuntos.length} files`, `${p.adjuntos.length} archivos`)}</p>}
        <TarjetasDelMensaje registros={leeRegistros(meta)} />
        {p.estado === "fallo" && (
          <p className="chat-fallo" role="alert">
            {t("Not sent", "No se envió")} · <button type="button" className="chat-enlace" onClick={() => chat.hace.reintentar(p)}>{t("Try again", "Reintentar")}</button>
            {" "}· <button type="button" className="chat-enlace" onClick={() => chat.hace.descartar(p)}>{t("Discard", "Descartar")}</button>
            {p.codigo && p.codigo !== "sin-conexion" && <small> {textoDeError(p.codigo, t)}</small>}
          </p>
        )}
      </div>
    </li>
  );
}

/** Editar en su sitio: Enter guarda, Esc cancela. */
export function Edicion({ m, candidatos, onCerrar }: { m: Mensaje; candidatos: readonly Persona[]; onCerrar: () => void }) {
  const { t, lang } = usePrefs();
  const { chat, nombreDe } = useEntorno();
  const { ocupado, error, corre } = useCorre();
  const [b, setB] = useState<Borrador>(() => ({ texto: textoVisible(m), elegidas: m.menciones.map((id) => ({ id, nombre: nombreDe(id) })) }));
  const que = alGuardarLaEdicion(m, b.texto, lang);
  const puede = que.hace !== "nada" && largoDe(b.texto) <= LARGO_MAXIMO_DE_MENSAJE && !ocupado;
  const guarda = () => {
    if (!puede) return;
    if (que.hace === "cerrar") { onCerrar(); return; }
    void corre(async () => { await chat.hace.editar(m, que.cuerpo, mencionesDelTexto(b.texto, b.elegidas)); onCerrar(); });
  };
  return (
    <li className="chat-mensaje cabeza editando" data-unsaved="">
      <Foto nombre={m.autor_nombre} url={m.autor_id ? chat.estado.personas.get(m.autor_id)?.avatar_url : null} />
      <div className="chat-mensaje-cuerpo">
        <CampoConMenciones borrador={b} onCambia={setB} candidatos={candidatos} onIntro={guarda} onEsc={onCerrar} etiqueta={t("Edit message", "Editar mensaje")} enfoca formato={conFormato(m.meta)} />
        <Fallo texto={error} />
        <div className="chat-edicion-pie">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={!puede} onClick={guarda}>{t("Save", "Guardar")}</button>
        </div>
      </div>
    </li>
  );
}

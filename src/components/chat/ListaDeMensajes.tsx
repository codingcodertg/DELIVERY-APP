"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LARGO_MAXIMO_DE_MENSAJE, type Mensaje, type Persona } from "@/lib/chat/contrato";
import { etiquetaDeDia, horaDe, mencionesDelTexto, renglones, textoDeError, troceaCuerpo } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { CampoConMenciones, largoDe, type Borrador } from "./CuadroDeEscribir";
import { Dialogo, Fallo, Foto, Icono, Pregunta, useCorre, useEntorno, useTextoDeError } from "./Comunes";
import type { Hilera, Pendiente } from "./estado/reductor";

const CERCA_DEL_FINAL = 48;
const CERCA_DEL_PRINCIPIO = 300;
const MANTENER_PULSADO_MS = 450;

/** Qué se puede hacer con un mensaje. La base decide de verdad; aquí se quita lo que iba a decir que no. */
interface Permisos { editar: boolean; borrar: boolean; noLeido: boolean }

/** Los mensajes de una conversación, del más viejo al más nuevo. Se monta de nuevo con cada conversación (`key`). */
export function ListaDeMensajes({ c, hilera, candidatos, archivada, puedoPublicar, soyMiembro, resalta }: {
  c: string; hilera: Hilera; candidatos: readonly Persona[]; archivada: boolean; puedoPublicar: boolean; soyMiembro: boolean;
  /** Un mensaje al que se llegó por su dirección: se lleva a la vista y se marca un momento. */
  resalta: string | null;
}) {
  const { t, lang } = usePrefs();
  const { chat, yo, soyAdmin, nombreDe, avisa } = useEntorno();
  const { textoDe } = useTextoDeError();
  const { hace } = chat;
  const caja = useRef<HTMLDivElement>(null);
  const previo = useRef<{ alto: number; primero: string | undefined; pendientes: number } | null>(null);
  const pegado = useRef(true);
  const dedo = useRef<Dedo>({ x: 0, y: 0 });
  const [abajo, setAbajo] = useState(true);
  const [editando, setEditando] = useState<string | null>(null);
  const [hoja, setHoja] = useState<Mensaje | null>(null);
  const [borrando, setBorrando] = useState<Mensaje | null>(null);
  const { mensajes, pendientes, raya, hayMas, antiguos } = hilera;
  const filas = renglones(mensajes, { raya, yo });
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

  const permisos = (m: Mensaje): Permisos => ({
    editar: m.autor_id === yo && m.tipo === "normal" && soyMiembro && !archivada && puedoPublicar,
    borrar: (m.autor_id === yo || soyAdmin) && soyMiembro && !archivada,
    noLeido: m.autor_id !== yo && soyMiembro,
  });
  const copia = async (m: Mensaje) => {
    try { await navigator.clipboard.writeText(m.cuerpo); avisa(t("Text copied", "Texto copiado")); }
    catch { avisa(t("The text couldn't be copied.", "No se pudo copiar el texto.")); }
  };
  const noLeido = async (m: Mensaje) => {
    try { await hace.noLeidoDesde(m); avisa(t("Marked as unread", "Marcado como no leído")); } catch (e) { avisa(textoDe(e)); }
  };
  const acciones = (m: Mensaje) => {
    const p = permisos(m);
    return [
      { clave: "copiar", icono: "copiar" as const, texto: t("Copy text", "Copiar texto"), hace: () => void copia(m) },
      ...(p.noLeido ? [{ clave: "noleido", icono: "noleido" as const, texto: t("Mark as unread from here", "Marcar como no leído desde aquí"), hace: () => void noLeido(m) }] : []),
      ...(p.editar ? [{ clave: "editar", icono: "editar" as const, texto: t("Edit", "Editar"), hace: () => setEditando(m.id) }] : []),
      ...(p.borrar ? [{ clave: "borrar", icono: "borrar" as const, texto: t("Delete", "Borrar"), hace: () => setBorrando(m) }] : []),
    ];
  };

  // Un solo alto con Tab en toda la lista: con las flechas se va de un mensaje a otro y Enter abre sus acciones.
  const tecla = (e: React.KeyboardEvent) => {
    const aqui = e.target as HTMLElement;
    if (!aqui.dataset.mensaje) return;
    if (e.key === "Enter") { const m = mensajes.find((x) => x.id === aqui.dataset.mensaje); if (m) { e.preventDefault(); setHoja(m); } return; }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const todos = [...(caja.current?.querySelectorAll<HTMLElement>("[data-mensaje]") ?? [])];
    todos[todos.indexOf(aqui) + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
  };

  // Lo último que dijo otra persona estando aquí, para un lector de pantalla (lo antiguo que se carga no se lee solo).
  const [dicho, setDicho] = useState("");
  const vistoHasta = useRef(mensajes.at(-1)?.seq ?? 0);
  useEffect(() => {
    const m = mensajes.at(-1);
    if (!m || m.seq <= vistoHasta.current) return;
    vistoHasta.current = m.seq;
    if (m.autor_id !== yo) setDicho(`${m.autor_nombre}: ${m.cuerpo.slice(0, 200)}`);
  }, [mensajes, yo]);

  const editado = editando ? mensajes.find((m) => m.id === editando) : undefined;
  return (
    <>
      <div ref={caja} className="chat-rollo" onScroll={alRodar} onKeyDown={tecla}>
        {hayMas && (
          <button type="button" className="btn btn-ghost btn-sm chat-anteriores" disabled={antiguos === "cargando"} onClick={() => void hace.antiguos(c)}>
            {antiguos === "cargando" ? t("Loading…", "Cargando…") : antiguos === "error" ? t("Couldn't load. Try again", "No se pudo cargar. Reintentar") : t("Earlier messages", "Mensajes anteriores")}
          </button>
        )}
        {!hayMas && mensajes.length + pendientes.length > 0 && <p className="chat-nota chat-principio">{t("This is the beginning of the conversation.", "Aquí empieza la conversación.")}</p>}
        {mensajes.length + pendientes.length === 0 && <p className="chat-vacio">{t("No messages yet.", "Todavía no hay mensajes.")}</p>}
        <ol className="chat-lista" aria-label={t("Messages", "Mensajes")}>
          {filas.map((r) => {
            if (r.clase === "dia") return <li key={r.clave} className="chat-dia"><span>{etiquetaDeDia(r.dia, hoy, lang)}</span></li>;
            if (r.clase === "nuevos") return <li key={r.clave} className="chat-nuevos" data-nuevos><span>{t("New", "Nuevos")}</span></li>;
            const m = r.mensaje;
            if (editado && m.id === editado.id) return <Edicion key={r.clave} m={m} candidatos={candidatos} onCerrar={() => setEditando(null)} />;
            const persona = m.autor_id ? chat.estado.personas.get(m.autor_id) : undefined;
            return (
              <li key={r.clave} data-mensaje={m.id} tabIndex={m === mensajes.at(-1) ? 0 : -1}
                className={"chat-mensaje" + (r.cabeza ? " cabeza" : "") + (m.menciones.includes(yo) ? " para-mi" : "") + (resalta === m.id ? " resaltado" : "")}
                {...alMantener(dedo.current, () => setHoja(m))}>
                {r.cabeza ? <Foto nombre={m.autor_nombre} url={persona?.avatar_url} /> : <time className="chat-mensaje-hora" dateTime={m.creado_en}>{horaDe(m.creado_en, lang)}</time>}
                <div className="chat-mensaje-cuerpo">
                  {r.cabeza && <p className="chat-mensaje-autor"><strong>{m.autor_nombre}</strong> <time dateTime={m.creado_en}>{horaDe(m.creado_en, lang)}</time></p>}
                  <Texto cuerpo={m.cuerpo} menciones={m.menciones} yo={yo} nombreDe={nombreDe} editado={m.editado_en ? t("(edited)", "(editado)") : null} />
                </div>
                <div className="chat-acciones">
                  {acciones(m).map((a) => (
                    <button key={a.clave} type="button" tabIndex={-1} className={"chat-icono" + (a.clave === "borrar" ? " peligro" : "")} aria-label={a.texto} title={a.texto} onClick={a.hace}><Icono de={a.icono} tam={16} /></button>
                  ))}
                </div>
              </li>
            );
          })}
          {pendientes.map((p) => <Saliendo key={p.id} p={p} />)}
        </ol>
      </div>
      {!abajo && (chat.estado.filas.find((f) => f.conversacion_id === c)?.sin_leer ?? 0) > 0 && (
        <button type="button" className="chat-hay-nuevos" onClick={alFinal}><Icono de="abajo" tam={16} /> {t("Go to the latest messages", "Ir a los últimos mensajes")}</button>
      )}
      <p className="chat-oculto" aria-live="polite">{dicho}</p>
      {hoja && (
        <Dialogo titulo={t("Message actions", "Acciones del mensaje")} onCerrar={() => setHoja(null)} clase="hoja">
          <p className="chat-hoja-texto">{hoja.cuerpo.slice(0, 140)}</p>
          {acciones(hoja).map((a, i) => (
            <button key={a.clave} type="button" data-foco={i === 0 ? "" : undefined} className={"chat-hoja-accion" + (a.clave === "borrar" ? " peligro" : "")} onClick={() => { setHoja(null); a.hace(); }}><Icono de={a.icono} /> {a.texto}</button>
          ))}
        </Dialogo>
      )}
      {borrando && (
        <Pregunta titulo={t("Delete this message?", "¿Borrar este mensaje?")} si={t("Delete", "Borrar")} onCerrar={() => setBorrando(null)} onSi={() => hace.borrar(c, borrando.id)}
          texto={t("It disappears for everyone in the conversation. This can't be undone.", "Desaparece para todos los de la conversación. No se puede deshacer.")} />
      )}
    </>
  );
}

/** Mantener pulsado con el dedo abre las acciones; moverlo (rodar) lo cancela. Con ratón no hace nada. */
interface Dedo { reloj?: ReturnType<typeof setTimeout>; x: number; y: number }
function alMantener(d: Dedo, abre: () => void) {
  const suelta = () => clearTimeout(d.reloj);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType !== "touch" || (e.target as HTMLElement).closest("a, button")) return;
      d.x = e.clientX; d.y = e.clientY;
      suelta();
      d.reloj = setTimeout(abre, MANTENER_PULSADO_MS);
    },
    onPointerMove: (e: React.PointerEvent) => { if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 10) suelta(); },
    onPointerUp: suelta, onPointerCancel: suelta, onPointerLeave: suelta,
  };
}

/** El texto de un mensaje: SIEMPRE nodos de texto; solo una dirección http(s) se vuelve enlace. */
const Texto = memo(function Texto({ cuerpo, menciones, yo, nombreDe, editado }: { cuerpo: string; menciones: readonly string[]; yo: string; nombreDe: (id: string) => string; editado: string | null }) {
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
function Saliendo({ p }: { p: Pendiente }) {
  const { t } = usePrefs();
  const { chat, yo, nombreDe } = useEntorno();
  const nombre = nombreDe(yo);
  return (
    <li className={"chat-mensaje cabeza " + (p.estado === "fallo" ? "fallido" : "saliendo")}>
      <Foto nombre={nombre} url={chat.estado.personas.get(yo)?.avatar_url} />
      <div className="chat-mensaje-cuerpo">
        <p className="chat-mensaje-autor"><strong>{nombre}</strong> {p.estado === "enviando" && <span className="chat-nota">{t("Sending…", "Enviando…")}</span>}</p>
        <Texto cuerpo={p.cuerpo} menciones={p.menciones} yo={yo} nombreDe={nombreDe} editado={null} />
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
function Edicion({ m, candidatos, onCerrar }: { m: Mensaje; candidatos: readonly Persona[]; onCerrar: () => void }) {
  const { t } = usePrefs();
  const { chat, nombreDe } = useEntorno();
  const { ocupado, error, corre } = useCorre();
  const [b, setB] = useState<Borrador>(() => ({ texto: m.cuerpo, elegidas: m.menciones.map((id) => ({ id, nombre: nombreDe(id) })) }));
  const largo = largoDe(b.texto);
  const puede = largo > 0 && largo <= LARGO_MAXIMO_DE_MENSAJE && !ocupado;
  const guarda = () => {
    if (!puede) return;
    if (b.texto.trim() === m.cuerpo) { onCerrar(); return; }
    void corre(async () => { await chat.hace.editar(m, b.texto.trim(), mencionesDelTexto(b.texto, b.elegidas)); onCerrar(); });
  };
  return (
    <li className="chat-mensaje cabeza editando" data-unsaved="">
      <Foto nombre={m.autor_nombre} url={m.autor_id ? chat.estado.personas.get(m.autor_id)?.avatar_url : null} />
      <div className="chat-mensaje-cuerpo">
        <CampoConMenciones borrador={b} onCambia={setB} candidatos={candidatos} onIntro={guarda} onEsc={onCerrar} etiqueta={t("Edit message", "Editar mensaje")} enfoca />
        <Fallo texto={error} />
        <div className="chat-edicion-pie">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={!puede} onClick={guarda}>{t("Save", "Guardar")}</button>
        </div>
      </div>
    </li>
  );
}

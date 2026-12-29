"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FilaDeResumen, NivelDeAvisos } from "@/lib/chat/contrato";
import { AVISOS_DE_FABRICA, NIVELES, comoAvisa, distintas, esDistinta, explicaElNivel, hilosDe, hilosParaGuardar, nivelDe, nivelesPara, nivelParaGuardar, nombreCorto, nombreDelNivel, seSabe, type ComoAvisa } from "@/lib/chat/niveles";
import { tieneNuevo } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { Dialogo, Fallo, Icono, Signo, useCapacidades, useCorre, useEntorno, useTextoDeError } from "./Comunes";
import { tragaElClic, type Dedo } from "./Mensaje";

/**
 * Qué me avisa cada conversación. Las mismas opciones salen en tres sitios: la campana de la conversación, el menú de su fila
 * en la lista y sus detalles. Todo se guarda al tocar. Las reglas están en `lib/chat/niveles.ts`; quién suena lo decide la base.
 */

const ICONO = { todo: "campana", menciones: "arroba", nada: "callada", silenciada: "callada" } as const satisfies Record<ComoAvisa, string>;

/** Mis valores y si la base ya los guarda (sin la 450 no: entonces no se ofrecen el general ni la casilla de los hilos). */
function useMisAvisos() {
  const { chat } = useEntorno();
  const { misAvisos } = chat.estado;
  return { mios: misAvisos ?? AVISOS_DE_FABRICA, sePuede: !!misAvisos, crudo: misAvisos };
}

function Opcion({ tipo, nombre, marcada, apagada = false, onCambia, children, explica }: {
  tipo: "radio" | "checkbox"; nombre?: string; marcada: boolean; apagada?: boolean; onCambia: (si: boolean) => void; children: React.ReactNode; explica?: string;
}) {
  return (
    <label className={"chat-casilla" + (apagada ? " apagada" : "")}>
      <input type={tipo} name={nombre} checked={marcada} disabled={apagada} onChange={(e) => onCambia(e.target.checked)} />
      <span>{children}{explica && <small>{explica}</small>}</span>
    </label>
  );
}

/** Las opciones de una conversación. */
export function OpcionesDeAvisos({ fila }: { fila: FilaDeResumen }) {
  const { t } = usePrefs();
  const { chat, abre } = useEntorno();
  const hay = useCapacidades();
  const { mios, sePuede, crudo } = useMisAvisos();
  const { error, corre } = useCorre();
  const id = useId();
  const sabe = seSabe(fila, crudo);
  const c = fila.conversacion_id;
  const nivel = nivelDe(fila, mios);
  const niveles = nivelesPara(fila, mios);
  const cambia = (cambios: Parameters<typeof chat.hace.preferencias>[1]) => void corre(() => chat.hace.preferencias(c, cambios));
  return (
    <div className="chat-avisos">
      {niveles.length > 0 && (
        <fieldset>
          <legend className="chat-rotulo">{t("Notify me about", "Avisarme de")}</legend>
          {niveles.map((n) => (
            <Opcion key={n} tipo="radio" nombre={id} marcada={sabe && nivel === n} apagada={fila.silenciado} onCambia={() => cambia({ avisos: crudo === undefined ? n : nivelParaGuardar(fila, n, mios) })} explica={sabe && nivel === n ? explicaElNivel(n, t) : undefined}>
              {nombreDelNivel(n, t)}
            </Opcion>
          ))}
        </fieldset>
      )}
      {hay.hilos && sePuede && (
        <Opcion tipo="checkbox" marcada={nivel !== "nada" && hilosDe(fila, mios)} apagada={fila.silenciado || nivel === "nada"} onCambia={(si) => cambia({ avisos_hilos: hilosParaGuardar(si, mios) })}
          explica={t("The ones you started, replied to, were mentioned in or chose to follow.", "Los que empezaste, contestaste, te mencionaron o elegiste seguir.")}>
          {t("Replies in threads I follow", "Respuestas en los hilos que sigo")}
        </Opcion>
      )}
      <Opcion tipo="checkbox" marcada={fila.silenciado} onCambia={(silenciado) => cambia({ silenciado })}
        explica={t("No notifications. It turns gray in your list, without bold or a number unless you're mentioned.", "No te avisa. Sale atenuada en tu lista, sin negrita ni número salvo que te mencionen.")}>
        {t("Mute", "Silenciar")}
      </Opcion>
      <Fallo texto={error} />
      <p className="chat-avisos-pie">
        {esDistinta(fila, mios) && <button type="button" className="chat-enlace" onClick={() => cambia({ avisos: "predeterminado", silenciado: false, ...(sePuede ? { avisos_hilos: null } : {}) })}>{t("Back to my general setting", "Volver a mi valor general")}</button>}
        <button type="button" className="chat-enlace" onClick={() => abre("avisos")}>{t("My notifications", "Mis notificaciones")}</button>
      </p>
    </div>
  );
}

// ---- Dónde se abren --------------------------------------------------------------------------------------------------

const MARGEN = 8;
export interface Punto { x: number; y: number }

/** Junto a donde se pulsó, sin salirse de la ventana; en el teléfono, una hoja desde abajo. */
function Flotante({ en, titulo, onCerrar, children }: { en: Punto; titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  const { telefono } = useEntorno();
  // La campana del teléfono vive en la barra de arriba: la hoja se dibuja fuera, para no heredar sus colores.
  if (telefono) return createPortal(<Dialogo titulo={titulo} onCerrar={onCerrar} clase="hoja">{children}</Dialogo>, document.querySelector(".chat-marco") ?? document.body);
  return <Tarjeta en={en} titulo={titulo} onCerrar={onCerrar}>{children}</Tarjeta>;
}

function Tarjeta({ en, titulo, onCerrar, children }: { en: Punto; titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  const caja = useRef<HTMLDivElement>(null);
  const cierra = useRef(onCerrar);
  useEffect(() => { cierra.current = onCerrar; });
  const [sitio, setSitio] = useState<Punto>(en);
  const [antes] = useState(() => document.activeElement as HTMLElement | null);
  useLayoutEffect(() => {
    const r = caja.current!.getBoundingClientRect();
    setSitio({ x: Math.max(MARGEN, Math.min(en.x, window.innerWidth - r.width - MARGEN)), y: Math.max(MARGEN, Math.min(en.y, window.innerHeight - r.height - MARGEN)) });
  }, [en.x, en.y]);
  useEffect(() => {
    const el = caja.current;
    el?.focus();
    const fuera = (e: PointerEvent) => { if (!el?.contains(e.target as Node)) cierra.current(); };
    const mide = () => cierra.current();
    document.addEventListener("pointerdown", fuera);
    window.addEventListener("resize", mide);
    return () => {
      document.removeEventListener("pointerdown", fuera);
      window.removeEventListener("resize", mide);
      // Si se cerró tocando otra cosa, el foco ya está allí.
      if (antes?.isConnected && (!document.activeElement || document.activeElement === document.body)) antes.focus();
    };
  }, [antes]);
  return (
    <div ref={caja} className="chat-flotante" role="dialog" aria-label={titulo} tabIndex={-1} style={{ left: sitio.x, top: sitio.y }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCerrar(); } }}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) onCerrar(); }}>
      <h3>{titulo}</h3>
      {children}
    </div>
  );
}

const useTitulo = (fila: FilaDeResumen) => { const { nombreDeFila } = useEntorno(); return (fila.tipo === "canal" ? "#" : "") + nombreDeFila(fila); };

/** La campana del encabezado: dice cómo avisa esta conversación, y al tocarla se cambia. */
export function BotonDeAvisos({ fila }: { fila: FilaDeResumen }) {
  const { t } = usePrefs();
  const { telefono } = useEntorno();
  const { mios, crudo } = useMisAvisos();
  const titulo = useTitulo(fila);
  const sabe = seSabe(fila, crudo);
  const [en, setEn] = useState<Punto | null>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const como = comoAvisa(fila, mios);
  const dice = t("Notifications", "Notificaciones") + (sabe ? ": " + nombreDelNivel(como, t) : "");
  const abre = () => { const r = boton.current!.getBoundingClientRect(); setEn({ x: r.right - 340, y: r.bottom + 6 }); };
  return (
    <>
      <button ref={boton} type="button" className={telefono ? "chat-barra-boton chat-barra-campana" : "chat-conv-miembros chat-campana"} aria-haspopup="dialog" aria-expanded={!!en} aria-label={dice} title={dice}
        // Con la tarjeta abierta, tocar fuera la cierra: que este mismo toque no la vuelva a abrir.
        onPointerDown={(e) => { if (en) e.currentTarget.dataset.cierra = "1"; }}
        onClick={(e) => { const era = e.currentTarget.dataset.cierra; delete e.currentTarget.dataset.cierra; if (!era) abre(); }}>
        <Icono de={como === "menciones" ? "timbre" : ICONO[como]} tam={telefono ? 20 : 18} />{!telefono && <> {sabe ? nombreCorto(como, t) : t("Notifications", "Notificaciones")}</>}
      </button>
      {en && <Flotante en={en} titulo={t(`Notifications · ${titulo}`, `Notificaciones · ${titulo}`)} onCerrar={() => setEn(null)}><OpcionesDeAvisos fila={fila} /></Flotante>}
    </>
  );
}

/** En la fila de la lista solo se dice lo que se aparta de lo normal: así destaca. */
export function SenalDeAvisos({ fila }: { fila: FilaDeResumen }) {
  const { t } = usePrefs();
  const { mios } = useMisAvisos();
  const como = comoAvisa(fila, mios);
  if (!fila.silenciado && fila.avisos === "predeterminado") return null;
  if (!esDistinta(fila, mios)) return null;
  const dice = como === "silenciada" ? t("Muted", "Silenciada") : t("Notifications", "Notificaciones") + ": " + nombreDelNivel(como, t);
  return <span className="chat-fila-callada" title={dice}><Icono de={ICONO[como]} tam={14} /><span className="chat-oculto">{dice}</span></span>;
}

const MANTENER_PULSADA_MS = 450;
/** Clic derecho en la fila o, con el dedo, mantenerla pulsada; moverlo (rodar) lo cancela. Va en el enlace de la fila. */
export function alPedirMenu(d: Dedo, abre: (p: Punto) => void) {
  const suelta = () => { clearTimeout(d.reloj); d.reloj = undefined; };
  return {
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      // En Android, mantener pulsada manda además su propio «contextmenu»: si ya se abrió, no se abre otra vez.
      if ((e.nativeEvent as PointerEvent).pointerType === "touch" && !d.reloj) return;
      suelta();
      const r = e.currentTarget.getBoundingClientRect();
      abre(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 24, y: r.bottom });   // con el teclado no hay sitio
    },
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType !== "touch") return;
      d.x = e.clientX; d.y = e.clientY;
      suelta();
      d.reloj = setTimeout(() => { d.reloj = undefined; tragaElClic(); abre({ x: d.x, y: d.y }); }, MANTENER_PULSADA_MS);
    },
    onPointerMove: (e: React.PointerEvent) => { if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 10) suelta(); },
    onPointerUp: suelta, onPointerCancel: suelta, onPointerLeave: suelta,
  };
}

/** El menú de una fila de la lista. Vive en la lista, no en la fila: al silenciarla puede cambiar de sección. «alMover»: abrir «Mover a sección». */
export function MenuDeFila({ c, en, onCerrar, alMover }: { c: string; en: Punto; onCerrar: () => void; alMover: () => void }) {
  const { t } = usePrefs();
  const { chat, avisa } = useEntorno();
  const { textoDe } = useTextoDeError();
  const fila = chat.estado.filas.find((f) => f.conversacion_id === c);
  if (!fila) return null;
  // El menú ya se cerró cuando llega un fallo: se dice en la franja de arriba.
  const favorita = () => { onCerrar(); chat.hace.preferencias(c, { destacado: !fila.destacado }).catch((e: unknown) => avisa(textoDe(e))); };
  return <MenuAbierto fila={fila} en={en} onCerrar={onCerrar} t={t} leida={() => { chat.hace.todoLeido(c); onCerrar(); }} favorita={favorita} alMover={alMover} />;
}
function MenuAbierto({ fila, en, onCerrar, leida, favorita, alMover, t }: { fila: FilaDeResumen; en: Punto; onCerrar: () => void; leida: () => void; favorita: () => void; alMover: () => void; t: (en: string, es: string) => string }) {
  const titulo = useTitulo(fila);
  return (
    <Flotante en={en} titulo={titulo} onCerrar={onCerrar}>
      {(tieneNuevo(fila) || fila.sin_leer > 0) && <button type="button" className="chat-hoja-accion" onClick={leida}><Icono de="noleido" /> {t("Mark as read", "Marcar como leído")}</button>}
      <button type="button" className="chat-hoja-accion" onClick={favorita}><Icono de="estrella" /> {fila.destacado ? t("Remove from favorites", "Quitar de favoritos") : t("Add to favorites", "Añadir a favoritos")}</button>
      <button type="button" className="chat-hoja-accion" aria-haspopup="dialog" onClick={alMover}><Icono de="reenviar" /> {t("Move to section", "Mover a sección")}</button>
      <OpcionesDeAvisos fila={fila} />
    </Flotante>
  );
}

// ---- Mis notificaciones ----------------------------------------------------------------------------------------------

/** Lo mío para todos los canales, y la lista de conversaciones que avisan de otra manera. */
export function MisNotificaciones() {
  const { t } = usePrefs();
  const { chat, abre, nombreDeFila } = useEntorno();
  const hay = useCapacidades();
  const { mios, sePuede, crudo } = useMisAvisos();
  const { error, corre } = useCorre();
  const id = useId();
  const { hace } = chat;
  const faltan = crudo === undefined;
  useEffect(() => { if (faltan) void hace.misAvisos(); }, [faltan, hace]);
  const suyas = distintas(chat.estado.filas, mios).sort((a, b) => Number(b.tipo === "canal") - Number(a.tipo === "canal") || nombreDeFila(a).localeCompare(nombreDeFila(b)));
  const general: Record<NivelDeAvisos, string> = {
    todo: t("You get a notification for each message in your channels.", "Te avisa con cada mensaje de tus canales."),
    menciones: t("In your channels, you get a notification only when someone mentions you.", "En tus canales, te avisa solo cuando te mencionan."),
    nada: t("Your channels never notify you, not even when someone mentions you.", "Tus canales no te avisan nunca, tampoco si te mencionan."),
  };
  const pon = (f: FilaDeResumen, x: ComoAvisa) => corre(() => hace.preferencias(f.conversacion_id, x === "silenciada" ? { silenciado: true } : { silenciado: false, avisos: faltan ? x : nivelParaGuardar(f, x, mios) }));
  return (
    <Dialogo titulo={t("My notifications", "Mis notificaciones")} onCerrar={() => abre(null)}>
      {sePuede ? (
        <div className="chat-avisos">
          <fieldset>
            <legend className="chat-rotulo">{t("In all my channels", "En todos mis canales")}</legend>
            {NIVELES.map((n) => (
              <Opcion key={n} tipo="radio" nombre={id} marcada={mios.canales === n} onCambia={() => void corre(() => hace.cambiarMisAvisos({ canales: n }))} explica={mios.canales === n ? general[n] : undefined}>{nombreDelNivel(n, t)}</Opcion>
            ))}
          </fieldset>
          {hay.hilos && (
            <Opcion tipo="checkbox" marcada={mios.hilos} onCambia={(hilos) => void corre(() => hace.cambiarMisAvisos({ hilos }))}
              explica={t("In channels and in direct messages.", "En los canales y en los mensajes directos.")}>{t("Replies in threads I follow", "Respuestas en los hilos que sigo")}</Opcion>
          )}
          <p className="chat-nota">{t("Direct messages always notify you, unless you mute one.", "Los mensajes directos te avisan siempre, salvo que silencies alguno.")}</p>
        </div>
      ) : faltan ? <p className="chat-nota">{t("Your general setting hasn't loaded. Check your connection and open this again.", "Tu valor general no ha cargado. Revisa tu conexión y vuelve a abrir esto.")}</p>
        : <p className="chat-nota">{t("Channels notify you when someone mentions you, and direct messages always. You can change each one from its bell.", "Los canales te avisan cuando te mencionan, y los mensajes directos siempre. Cada uno se cambia en su campana.")}</p>}
      <Fallo texto={error} />
      <h3 className="chat-rotulo chat-distintas-titulo">{t("With their own setting", "Con un ajuste propio")}</h3>
      {suyas.length === 0 ? <p className="chat-nota">{t("None. To change one, use the bell at the top of the conversation.", "Ninguna. Para cambiar una, usa la campana de arriba en la conversación.")}</p> : (
        <ul className="chat-distintas">
          {suyas.map((f) => {
            const nombre = nombreDeFila(f), como = comoAvisa(f, mios), hilos = hilosDe(f, mios);
            const opciones: readonly ComoAvisa[] = [...(nivelesPara(f, mios).length ? NIVELES : (["todo"] as const)), "silenciada"];
            return (
              <li key={f.conversacion_id}>
                <Signo de={f} />
                <span>{nombre}{hilos !== mios.hilos && (como === "todo" || como === "menciones") && <small>{hilos ? t("With threads", "Con hilos") : t("Without threads", "Sin hilos")}</small>}</span>
                <select value={como} aria-label={t(`Notifications for ${nombre}`, `Notificaciones de ${nombre}`)} onChange={(e) => void pon(f, e.target.value as ComoAvisa)}>
                  {opciones.map((n) => <option key={n} value={n}>{nombreDelNivel(n, t)}</option>)}
                </select>
                <button type="button" className="chat-icono" aria-label={t(`Back to the general setting: ${nombre}`, `Volver al valor general: ${nombre}`)} title={t("Back to the general setting", "Volver al valor general")}
                  onClick={() => void corre(() => hace.preferencias(f.conversacion_id, { avisos: "predeterminado", silenciado: false, ...(sePuede ? { avisos_hilos: null } : {}) }))}><Icono de="cerrar" tam={16} /></button>
              </li>
            );
          })}
        </ul>
      )}
    </Dialogo>
  );
}

"use client";

import { Component, Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fuenteDeRegistros } from "@/lib/chat/fuente-de-registros";
import { claveDeRegistro, type Registro } from "@/lib/chat/registros";
import type { ParadaBreve } from "@/lib/chat/registros-fuente";
import { queHaceEsc } from "@/lib/customers/abrir-trato";
import { usePrefs } from "@/lib/prefs";
import { Dialogo } from "../Comunes";
import { RutaEnTarjeta } from "./RutaEnTarjeta";
import { creaLibreta, nombreDeOrden, type Libreta } from "./vista-de-registros";

/** La ficha de verdad de Entregas arrastra su proveedor de datos: se baja al abrir la primera orden, no con el chat. */
const OrdenEnTarjeta = lazy(() => import("@/components/OrdenEnTarjeta").then((m) => ({ default: m.OrdenEnTarjeta })));
/** En el demo las órdenes del chat no están en los datos locales de Entregas; con este prefijo enseña una suya de ejemplo. */
const idDeLaTarjeta = (id: string) => (process.env.NEXT_PUBLIC_LOCAL_MODE === "true" ? "demo-o-" + id : id);

interface Registros {
  libreta: Libreta;
  /** Abre su tarjeta encima del chat. «quien» es lo que se tocó: ahí vuelve el foco. Solo si se puede ver. */
  abre: (r: Registro, quien: HTMLElement) => void;
}
const Contexto = createContext<Registros | null>(null);
/** null fuera del chat (las piezas del demo): ahí no hay fichas. */
export const useRegistros = (): Registros | null => useContext(Contexto);

type OrdenAbierta = { id: string; numero: string; quien: HTMLElement };
type RutaAbierta = { chofer: string; dia: string; nombre: string; quien: HTMLElement };

/**
 * Lo leído de las órdenes y rutas compartidas, y sus tarjetas. Se monta UNA vez, dentro del chat ya abierto. Las capas se pintan al
 * final y como hermanas (la ruta y, encima, la orden): nada del chat se desmonta al abrirlas.
 */
export function ProveedorDeRegistros({ children }: { children: React.ReactNode }) {
  const [libreta] = useState(() => creaLibreta(fuenteDeRegistros()));
  const [ruta, setRuta] = useState<RutaAbierta | null>(null);
  const [orden, setOrden] = useState<OrdenAbierta | null>(null);
  const capaDeOrden = useRef<HTMLDivElement>(null);
  const vuelta = useRef<{ quien: HTMLElement; rollo: Element | null; rodado: number } | null>(null);

  const abre = useCallback((r: Registro, quien: HTMLElement) => {
    const x = libreta.mira(claveDeRegistro(r));
    if (x.es === "orden" && x.vista.ve) { setOrden({ id: x.vista.orden.id, numero: x.vista.orden.numero, quien }); libreta.relee(r); }
    if (x.es === "ruta" && x.vista.ve && r.t === "ruta") setRuta({ chofer: r.chofer, dia: r.dia, nombre: x.vista.resumen.chofer.nombre, quien });
  }, [libreta]);
  const abreParada = useCallback((p: ParadaBreve, quien: HTMLElement) => { if (p.puedo_abrir) setOrden({ id: p.orden_id, numero: p.numero, quien }); }, []);

  const recuerda = (quien: HTMLElement) => {
    const rollo = quien.closest(".chat-rollo, .chat-ruta-paradas");
    vuelta.current = { quien, rollo, rodado: rollo?.scrollTop ?? 0 };
  };
  const cierraOrden = useCallback(() => {
    if (!orden) return;
    recuerda(orden.quien); setOrden(null);
    libreta.relee({ t: "orden", id: orden.id });
  }, [orden, libreta]);
  const cierraRuta = useCallback(() => {
    if (!ruta || orden) return;   // con una orden encima, la de abajo no se cierra
    recuerda(ruta.quien); setRuta(null);
    libreta.relee({ t: "ruta", chofer: ruta.chofer, dia: ruta.dia });
  }, [ruta, orden, libreta]);
  // Ya sin la capa (y después de lo que Dialogo haga con el foco): a lo que se tocó, sin mover ni un renglón.
  useEffect(() => {
    const v = vuelta.current;
    if (!v) return;
    vuelta.current = null;
    (v.quien.isConnected ? v.quien : document.querySelector<HTMLElement>(".chat-ruta"))?.focus({ preventScroll: true });
    if (v.rollo) v.rollo.scrollTop = v.rodado;
  }, [ruta, orden]);

  // El teclado con una tarjeta abierta, en captura: antes que Dialogo y que el panel del hilo, que también oyen Esc.
  useEffect(() => {
    if (!ruta && !orden) return;
    const tecla = (e: KeyboardEvent) => alTeclearConTarjeta(e, orden ? { capa: capaDeOrden.current, cierra: cierraOrden } : { capa: null, cierra: cierraRuta });
    window.addEventListener("keydown", tecla, true);
    return () => window.removeEventListener("keydown", tecla, true);
  }, [ruta, orden, cierraOrden, cierraRuta]);

  const valor = useMemo(() => ({ libreta, abre }), [libreta, abre]);
  return (
    <Contexto.Provider value={valor}>
      {children}
      {ruta && <RutaEnTarjeta chofer={ruta.chofer} dia={ruta.dia} nombre={ruta.nombre} onAbrir={abreParada} onCerrar={cierraRuta} />}
      {orden && <OrdenEncima orden={orden} capa={capaDeOrden} onCerrar={cierraOrden} />}
    </Contexto.Provider>
  );
}

const ENFOCABLES = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]';

/**
 * Esc cierra SOLO la de arriba, como en la tarjeta de Clientes (D-879): la ficha de la orden no oye Esc, así que se pulsa su ✕, que
 * pregunta si hay cambios sin guardar. Con una pregunta suya encima, Esc no cierra nada. Tab no se va al chat de debajo, y Ctrl+K
 * no abre «Ir a…» detrás de la tarjeta.
 */
function alTeclearConTarjeta(e: KeyboardEvent, a: { capa: HTMLElement | null; cierra: () => void }) {
  const donde = e.target instanceof Element ? e.target : null;
  const enElAire = !donde || donde === document.body;
  // Algo de fuera del chat (la burbuja de ayuda): es suyo. Lo marcado no cierra el hilo, que mira defaultPrevented.
  // La orden abierta cuelga de <body> (ver OrdenEncima), pero es del chat.
  if (!enElAire && !donde.closest(".chat-marco") && !a.capa?.contains(donde)) { if (e.key === "Escape") e.preventDefault(); return; }
  const para = () => { e.preventDefault(); e.stopPropagation(); };
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { para(); return; }
  if (e.isComposing) return;
  if (!a.capa) {
    // La ruta sola: Dialogo atiende lo que pasa dentro; esto, si el foco se quedó fuera.
    if (e.key === "Escape" && !donde?.closest(".chat-ruta")) { para(); a.cierra(); }
    return;
  }
  const arriba = [...document.querySelectorAll<HTMLElement>(".overlay, .lb")].at(-1), suya = a.capa.querySelector(".overlay");
  if (e.key === "Tab" && arriba) {
    const todos = [...arriba.querySelectorAll<HTMLElement>(ENFOCABLES)].filter((x) => x.offsetParent !== null);
    const primero = todos[0], ultimo = todos.at(-1), aqui = document.activeElement;
    const fuera = !arriba.contains(aqui);
    if (!primero || !ultimo) para();
    else if (fuera || aqui === (e.shiftKey ? primero : ultimo)) { para(); (e.shiftKey ? ultimo : primero).focus(); }
    return;
  }
  const que = queHaceEsc(e.key, !suya || arriba === suya);
  if (que === "nada") return;
  para();
  if (arriba?.matches(".lb")) { arriba.querySelector<HTMLElement>(".lb-close")?.click(); return; }   // una foto a pantalla completa
  if (que !== "cerrar") return;
  const x = [...(suya?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === "✕");
  if (x) x.click(); else a.cierra();
}

/**
 * La orden, encima de todo. Si no se puede bajar o revienta, se dice aquí: el chat de debajo (y lo escrito) sigue vivo.
 * Cuelga de <body>, fuera de «.chat-marco»: es la ficha de Entregas y tiene que verse como allí, sin los estilos del chat
 * (botones de 44 px en el teléfono, listas sin viñetas). Por eso su aviso usa el marco del hub y no el <Dialogo> del chat.
 */
function OrdenEncima({ orden, capa, onCerrar }: { orden: OrdenAbierta; capa: React.RefObject<HTMLDivElement | null>; onCerrar: () => void }) {
  const { t } = usePrefs();
  const titulo = nombreDeOrden(orden.numero, t);
  const aviso = (texto: string) => (
    <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={titulo}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <h3 style={{ margin: 0 }}>{titulo}</h3>
          <button type="button" className="btn btn-ghost" onClick={onCerrar} aria-label={t("Close", "Cerrar")}>✕</button>
        </div>
        <p className="hint" role="status">{texto}</p>
      </div>
    </div>
  );
  return createPortal(
    <div ref={capa} className="chat-orden-encima" data-orden-encima={orden.id} tabIndex={-1}>
      <SiFalla aviso={aviso(t("This order couldn't be opened. Reload the page and try again.", "No se pudo abrir esta orden. Recarga la página e inténtalo otra vez."))}>
        <Suspense fallback={aviso(t("Loading…", "Cargando…"))}>
          <TomaElFoco de={capa} />
          <OrdenEnTarjeta deliveryId={idDeLaTarjeta(orden.id)} etiqueta={orden.numero} onCerrar={onCerrar} />
        </Suspense>
      </SiFalla>
    </div>,
    document.body,
  );
}

/** La ficha de Entregas no toma el foco al abrirse. Va dentro del Suspense: después de que se vaya el «Cargando…», que lo devuelve. */
function TomaElFoco({ de }: { de: React.RefObject<HTMLElement | null> }) {
  useEffect(() => { de.current?.focus({ preventScroll: true }); }, [de]);
  return null;
}

class SiFalla extends Component<{ aviso: React.ReactNode; children: React.ReactNode }, { roto: boolean }> {
  state = { roto: false };
  static getDerivedStateFromError() { return { roto: true }; }
  componentDidCatch(e: unknown) { console.error("orden en el chat", e); }
  render() { return this.state.roto ? this.props.aviso : this.props.children; }
}

"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { SIN_PARTE_2, type Capacidades, type Conversacion, type FilaDeResumen } from "@/lib/chat/contrato";
import { usePrefs } from "@/lib/prefs";
import { initials } from "@/lib/utils";
import { textoDeError } from "@/lib/chat/vista";
import { codigoDe, type Chat } from "./estado/useChat";
import { tonoDe } from "./tono";

/** Lo pequeño que comparten todas las piezas del chat: el entorno, los iconos, la foto, el diálogo y el menú. */

// ---- El entorno -----------------------------------------------------------------------------------------------------
export type Ventana = "saltar" | "crear" | "mensaje" | "explorar" | "detalles" | "avisos" | "fijados" | "archivos";
/** Fase 3 (1B). Las vistas a pantalla entera que no son una conversación. */
export type VistaDeEncontrar = "guardados" | "actividad";
export interface Entorno {
  chat: Chat;
  yo: string;
  soyAdmin: boolean;
  vistaAdmin: boolean;
  telefono: boolean;
  /** El nombre de una persona, también si ya no está (por la firma de sus mensajes). */
  nombreDe: (id: string | null) => string;
  nombreDeFila: (f: Pick<FilaDeResumen, "tipo" | "nombre" | "miembros">) => string;
  /** Ir a una conversación (null: a la lista). */
  ve: (c: string | null) => void;
  /** Ir a un mensaje de una conversación (si es una respuesta, se abre su hilo). */
  veMensaje: (c: string, mensaje: string) => void;
  /** Abrir un hilo en el panel; sin «c», de la conversación abierta. */
  abreHilo: (raiz: string, c?: string) => void;
  cierraHilo: () => void;
  /** La vista «Hilos» (false: cerrarla). */
  veHilos: (si: boolean) => void;
  /** Fase 3. La vista «No leídos» (false: cerrarla). */
  veNoLeidos: (si: boolean) => void;
  /** Fase 3 (1B). «Guardados» o «Actividad» (null: cerrarla). */
  veVista: (v: VistaDeEncontrar | null) => void;
  abre: (v: Ventana | null) => void;
  avisa: (texto: string) => void;
}
const Contexto = createContext<Entorno | null>(null);
export const ProveedorDelEntorno = Contexto.Provider;
export function useEntorno(): Entorno {
  const e = useContext(Contexto);
  if (!e) throw new Error("useEntorno se usa dentro del chat");
  return e;
}

/** Qué hay de la parte 2. Mientras no se sepa, nada: la pantalla es la de la parte 1. */
export const useCapacidades = (): Capacidades => useEntorno().chat.estado.capacidades ?? SIN_PARTE_2;

/** Por debajo de 900 px: o la lista o la conversación, a pantalla completa. */
const CORTE = "(max-width: 899px)";
const oyeElCorte = (f: () => void) => { const m = window.matchMedia(CORTE); m.addEventListener("change", f); return () => m.removeEventListener("change", f); };
export const useTelefono = (): boolean => useSyncExternalStore(oyeElCorte, () => window.matchMedia(CORTE).matches, () => false);

// ---- Iconos (trazo propio, heredan el color del texto) --------------------------------------------------------------
const TRAZOS = {
  canal: "M9 4 7 20M17 4l-2 16M4.5 9H20M4 15h15.5",
  candado: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  mas: "M12 5v14M5 12h14",
  buscar: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20 20",
  atras: "M15 5l-7 7 7 7",
  puntos: "M5.5 12h.01M12 12h.01M18.5 12h.01",
  personas: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5M16 5.5a3 3 0 0 1 0 5.5M17.5 14.5c2 .7 3 2.3 3 4.5",
  editar: "M5 19l1-4L16 5l3 3L9 18zM14 7l3 3",
  borrar: "M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5",
  copiar: "M9 9h10v11H9zM5 15V4h10",
  reenviar: "M14 5l6 6-6 6M20 11H9a5 5 0 0 0-5 5v3",
  estrella: "M12 4l2.5 5.2 5.5.8-4 4 1 5.6-5-2.7-5 2.7 1-5.6-4-4 5.5-.8z",
  chincheta: "M9 4h6l-1 6 3 3H7l3-3zM12 13v7",
  marcador: "M7 4h10v16l-5-4-5 4z",
  archivo: "M7 3h7l4 4v14H7zM14 3v4h4",
  hecho: "M5 12.500l4.500 4.500L19 7",
  noleido: "M5 6h9M5 11h6M5 16h9M19 6.500h.01",
  enviar: "M4 12l16-7-6 15-3-6z",
  cerrar: "M6 6l12 12M18 6 6 18",
  abajo: "M12 5v14M6 13l6 6 6-6",
  hilo: "M5 5h14v10h-8l-4 4v-4H5zM9 9h6M9 12h4",
  carita: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM9 10h.01M15 10h.01M8.5 14c1 1.300 2.200 2 3.500 2s2.500-.7 3.500-2",
  campana: "M7.500 9a4.500 4.500 0 0 1 9 0c0 4 1.500 5.500 2 7h-13c.5-1.500 2-3 2-7M10.500 19h3M3.500 9.500a8 8 0 0 1 2-5M20.500 9.500a8 8 0 0 0-2-5",
  timbre: "M7.500 9a4.500 4.500 0 0 1 9 0c0 4 1.500 5.500 2 7h-13c.5-1.500 2-3 2-7M10.500 19h3",
  arroba: "M15.500 12a3.500 3.500 0 1 0-7 0 3.500 3.500 0 0 0 7 0zM15.500 8.500V13a2.250 2.250 0 0 0 4.500 0v-1a8 8 0 1 0-3 6.200",
  callada: "M9.500 5.500A4.500 4.500 0 0 1 16.500 9c0 2.500.6 4.200 1.500 5.500M7.500 9c0 4-1.500 5.500-2 7h11M10.500 19h3M4 4l16 16",
} as const;
export function Icono({ de, tam = 18 }: { de: keyof typeof TRAZOS; tam?: number }) {
  return (
    <svg width={tam} height={tam} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={de === "puntos" ? 3 : 1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false"><path d={TRAZOS[de]} /></svg>
  );
}

/** La foto de una persona, o sus iniciales sobre su color de siempre (el tono lo pinta chat.css). Decorativa: el nombre va escrito al lado. */
export function Foto({ nombre, url, clase = "" }: { nombre: string; url?: string | null; clase?: string }) {
  const foto = url && /^https?:\/\//.test(url) ? url : null;
  return (
    <span aria-hidden className={"chat-foto " + clase} style={foto ? { backgroundImage: `url(${JSON.stringify(foto)})` } : undefined} data-tono={foto ? undefined : tonoDe(nombre)}>
      {foto ? null : initials(nombre)}
    </span>
  );
}

/** El signo de una conversación: # o candado en un canal, la foto en un directo, cuántos son en un grupo. */
export function Signo({ de }: { de: Pick<FilaDeResumen, "tipo" | "privado" | "miembros" | "nombre"> | Pick<Conversacion, "tipo" | "privado"> }) {
  const { yo, nombreDe, chat } = useEntorno();
  if (de.tipo === "canal") return <span className="chat-signo"><Icono de={de.privado ? "candado" : "canal"} tam={16} /></span>;
  const otros = ("miembros" in de && de.miembros ? de.miembros : []).filter((x) => x !== yo);
  if (de.tipo === "grupo") return <span className="chat-signo chat-signo-grupo" aria-hidden>{otros.length}</span>;
  const id = otros[0] ?? yo;
  return <Foto nombre={nombreDe(id)} url={chat.estado.personas.get(id)?.avatar_url} clase="chica" />;
}

// ---- Diálogo --------------------------------------------------------------------------------------------------------
const ENFOCABLES = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]';

/** Una tarjeta encima: el foco no sale de ella, Esc y tocar fuera la cierran, y al cerrar vuelve a donde estaba. */
export function Dialogo({ titulo, onCerrar, clase = "", children }: { titulo: string; onCerrar: () => void; clase?: string; children: React.ReactNode }) {
  const { t } = usePrefs();
  const caja = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null;
    const el = caja.current;
    (el?.querySelector<HTMLElement>("[data-foco]") ?? el)?.focus();
    return () => { if (antes?.isConnected) antes.focus(); };
  }, []);
  const tecla = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); onCerrar(); return; }
    if (e.key !== "Tab" || !caja.current) return;
    const todos = [...caja.current.querySelectorAll<HTMLElement>(ENFOCABLES)].filter((x) => x.offsetParent !== null);
    const primero = todos[0], ultimo = todos.at(-1);
    if (!primero || !ultimo) { e.preventDefault(); return; }
    const aqui = document.activeElement;
    if (e.shiftKey && (aqui === primero || aqui === caja.current)) { e.preventDefault(); ultimo.focus(); }
    else if (!e.shiftKey && aqui === ultimo) { e.preventDefault(); primero.focus(); }
  };
  return (
    <div className="overlay chat-velo" onMouseDown={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div ref={caja} className={"modal chat-dialogo " + clase} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} onKeyDown={tecla}>
        <div className="chat-dialogo-cabeza">
          <h2 id={id}>{titulo}</h2>
          <button type="button" className="chat-icono" aria-label={t("Close", "Cerrar")} title={t("Close", "Cerrar")} onClick={onCerrar}><Icono de="cerrar" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Una pregunta de sí o no antes de algo que no tiene vuelta. */
export function Pregunta({ titulo, texto, si, onSi, onCerrar }: { titulo: string; texto: string; si: string; onSi: () => Promise<void>; onCerrar: () => void }) {
  const { t } = usePrefs();
  const { ocupado, error, corre } = useCorre();
  return (
    <Dialogo titulo={titulo} onCerrar={onCerrar} clase="estrecho">
      <p>{texto}</p>
      <Fallo texto={error} />
      <div className="chat-dialogo-pie">
        <button type="button" className="btn btn-ghost" onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
        <button type="button" className="btn btn-danger" data-foco disabled={ocupado} onClick={() => void corre(async () => { await onSi(); onCerrar(); })}>{si}</button>
      </div>
    </Dialogo>
  );
}

export const Fallo = ({ texto }: { texto: string | null }) => (texto ? <p className="chat-fallo" role="alert">{texto}</p> : null);

/** Hacer algo una vez: apaga el botón mientras va y guarda el error ya dicho en palabras. */
export function useCorre() {
  const { textoDe } = useTextoDeError();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);
  const corre = useCallback(async (f: () => Promise<void>) => {
    setOcupado(true); setError(null);
    try { await f(); } catch (e) { if (vivo.current) setError(textoDe(e)); } finally { if (vivo.current) setOcupado(false); }
  }, [textoDe]);
  return { ocupado, error, corre };
}
export function useTextoDeError() {
  const { t } = usePrefs();
  const textoDe = useCallback((e: unknown) => textoDeError(codigoDe(e), t), [t]);
  return { textoDe };
}

// ---- Menú -----------------------------------------------------------------------------------------------------------
/** Un botón que abre una lista corta de acciones. Flechas, Esc y tocar fuera. */
export function Menu({ etiqueta, icono, children }: { etiqueta: string; icono: keyof typeof TRAZOS; children: (cierra: () => void) => React.ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const cierra = () => setAbierto(false);
  useEffect(() => {
    if (!abierto) return;
    caja.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const fuera = (e: PointerEvent) => { if (!caja.current?.contains(e.target as Node) && !boton.current?.contains(e.target as Node)) setAbierto(false); };
    document.addEventListener("pointerdown", fuera);
    return () => document.removeEventListener("pointerdown", fuera);
  }, [abierto]);
  const tecla = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); cierra(); boton.current?.focus(); }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(caja.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };
  return (
    <span className="chat-menu-caja">
      <button ref={boton} type="button" className="chat-icono" aria-haspopup="menu" aria-expanded={abierto} aria-label={etiqueta} title={etiqueta} onClick={() => setAbierto((x) => !x)}><Icono de={icono} /></button>
      {abierto && <div ref={caja} className="chat-menu" role="menu" aria-label={etiqueta} onKeyDown={tecla}>{children(cierra)}</div>}
    </span>
  );
}

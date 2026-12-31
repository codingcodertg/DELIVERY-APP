"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { NOMBRE_DEL_CHAT, RUTA_DEL_CHAT, RUTA_DE_AJUSTES, type Acceso, type FilaDeResumen } from "@/lib/chat/contrato";
import { nombreDeConversacion, nombreDePersona, tituloDeLaPestana } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { todayISO } from "@/lib/utils";
import { TarjetaDeAvisosWeb } from "@/components/avisos-web/TarjetaDeAvisosWeb";
import { useAcceso } from "./admin/useAcceso";
import { MisNotificaciones } from "./AvisosPorCanal";
import { BarraLateral, Esqueleto } from "./BarraLateral";
import { ProveedorDelEntorno, useTelefono, type Entorno, type Ventana, type VistaDeEncontrar } from "./Comunes";
import { Conversacion } from "./Conversacion";
import type { Borrador } from "./CuadroDeEscribir";
import { CrearCanal, Detalles, ExplorarCanales, MensajeNuevo, SaltarA } from "./Dialogos";
import { useMarco } from "./MarcoDelChat";
import { etiquetaGenerica } from "./registros/elegidos";
import { ProveedorDeRegistros } from "./registros/useRegistros";
import { ProveedorDeReportes } from "./reportes/useReportes";
import { VistaDeNoLeidos } from "./noleidos/VistaDeNoLeidos";
import { VistaDeActividad } from "./actividad/VistaDeActividad";
import { ArchivosDeLaConversacion } from "./archivos/ArchivosDeLaConversacion";
import { FijadosDeLaConversacion } from "./encontrar/Fijados";
import { VistaDeGuardados } from "./encontrar/VistaDeGuardados";
import { VistaDeHilos } from "./VistaDeHilos";
import { borraLoDeOtros, creaGuardado, type Almacen } from "./estado/guardado";
import { useChat } from "./estado/useChat";

/** La puerta: pregunta UNA vez si puedo usar el chat. Mientras no, no se monta nada más ni se pide nada. */
export function ChatDeLaEmpresa() {
  const { t } = usePrefs();
  const acceso = useAcceso();
  if (!acceso) return <Esqueleto renglones={8} alto />;
  if (!acceso.puedo || !acceso.yo) {
    return (
      <main className="chat-centro">
        <div className="card chat-tarjeta">
          <h2>{t(`${NOMBRE_DEL_CHAT} isn't available for your account yet`, `${NOMBRE_DEL_CHAT} todavía no está disponible para tu cuenta`)}</h2>
          {acceso.soy_admin && <Link className="btn btn-primary" href={RUTA_DE_AJUSTES}>{t("Chat settings", "Ajustes del chat")}</Link>}
        </div>
      </main>
    );
  }
  return <Chat yo={acceso.yo} acceso={acceso} />;
}

const VACIO: Borrador = { texto: "", elegidas: [] };
/** El de la pestaña. null si el navegador no lo deja usar. */
const almacen = (): Almacen | null => { try { return window.sessionStorage; } catch { return null; } };

function Chat({ yo, acceso }: { yo: string; acceso: Acceso }) {
  const { t, lang } = usePrefs();
  const q = useSearchParams();
  const abierta = q.get("c");
  const mensaje = q.get("m");
  const hiloPedido = abierta ? q.get("h") : null;
  const telefono = useTelefono();
  // Lo que quedó escrito al salir del chat o al recargarse la página. Se lee antes de pintar: el cuadro toma su borrador al montarse.
  const [escrito] = useState(() => {
    const guardado = creaGuardado(almacen(), yo), { borradores, fallidos } = guardado.lee();
    const deVuelta = new Map<string, Borrador>([...borradores].map(([k, b]) => [k, {
      texto: b.texto, elegidas: b.elegidas, ...(b.registros ? { registros: b.registros.map((registro) => ({ registro, etiqueta: etiquetaGenerica(registro, todayISO(), t, lang), generica: true as const })) } : {}),
    }]));
    return { guardado, fallidos, borradores: deVuelta };
  });
  const chat = useChat(yo, abierta, hiloPedido, telefono && !!hiloPedido, escrito);
  const { estado } = chat;
  // Sin hilos en la base, la dirección de uno abre su conversación y nada más.
  const hilo = estado.capacidades?.hilos ? hiloPedido : null;
  const enHilos = !abierta && !!estado.capacidades?.hilos && q.get("v") === "hilos";
  const enNoLeidos = !abierta && q.get("v") === "noleidos";
  // Fase 3 (1B): solo si la base las tiene; si no, la dirección no abre nada.
  const enVista: VistaDeEncontrar | null = abierta ? null : q.get("v") === "guardados" && estado.capacidades?.guardar ? "guardados" : q.get("v") === "actividad" && estado.capacidades?.actividad ? "actividad" : null;
  const [ventana, setVentana] = useState<Ventana | null>(null);
  const [dicho, setDicho] = useState<{ texto: string } | null>(null);
  const borradores = useRef(escrito.borradores);
  useEffect(() => {
    const { guardado } = escrito;
    borraLoDeOtros(almacen(), yo);
    guardado.sigue();
    window.addEventListener("pagehide", guardado.vacia);   // una recarga no pasa por la limpieza de React
    return () => { window.removeEventListener("pagehide", guardado.vacia); guardado.para(); };
  }, [escrito, yo]);
  const { ponSaltar } = useMarco();

  // ---- La dirección manda: ?c= la conversación, ?m= un mensaje, ?h= el hilo abierto, ?v=hilos la vista «Hilos». Cambia sin
  // recargar y conserva lo demás. ----
  const pone = useCallback((d: { c?: string | null; m?: string; h?: string | null; v?: "hilos" | "noleidos" | VistaDeEncontrar }, empuja: boolean) => {
    const p = new URLSearchParams(window.location.search);
    for (const k of ["c", "m", "h", "v"] as const) { const x = d[k]; if (x) p.set(k, x); else p.delete(k); }
    const url = RUTA_DEL_CHAT + (p.toString() ? "?" + p.toString() : "");
    if (empuja) window.history.pushState(null, "", url); else window.history.replaceState(null, "", url);
  }, []);
  // En el teléfono, abrir desde la lista deja un paso atrás: el «atrás» del teléfono y el de la barra vuelven a la lista.
  const desdeLaLista = useRef(false);
  useEffect(() => { if (!abierta) desdeLaLista.current = false; }, [abierta]);
  const abre = useCallback((c: string, mas: { m?: string; h?: string } = {}) => {
    const empuja = telefono && !new URLSearchParams(window.location.search).get("c");
    if (empuja) desdeLaLista.current = true;
    pone({ c, ...mas }, empuja);
  }, [pone, telefono]);
  const ve = useCallback((c: string | null) => {
    if (c) abre(c);
    else if (telefono && desdeLaLista.current) window.history.back();
    else pone({}, false);
  }, [abre, pone, telefono]);
  const veMensaje = useCallback((c: string, m: string) => abre(c, { m }), [abre]);
  const alLlegarAlMensaje = useCallback((h: string | null) => pone({ c: abierta, h: h ?? hiloPedido }, false), [pone, abierta, hiloPedido]);
  // El hilo y la vista «Hilos», igual: en el teléfono dejan su propio paso atrás.
  const hiloConPaso = useRef(false);
  useEffect(() => { if (!hiloPedido) hiloConPaso.current = false; }, [hiloPedido]);
  const abreHilo = useCallback((h: string, c: string | null = abierta) => {
    if (!c) return;
    if (c !== abierta) { abre(c, { h }); return; }
    const empuja = telefono && !hiloPedido;
    if (empuja) hiloConPaso.current = true;
    pone({ c, h }, empuja);
  }, [abierta, hiloPedido, abre, pone, telefono]);
  const cierraHilo = useCallback(() => { if (telefono && hiloConPaso.current) window.history.back(); else pone({ c: abierta }, false); }, [abierta, pone, telefono]);
  const vistaConPaso = useRef(false);
  useEffect(() => { if (!abierta && !enHilos && !enNoLeidos && !enVista) vistaConPaso.current = false; }, [abierta, enHilos, enNoLeidos, enVista]);
  const veHilos = useCallback((si: boolean) => {
    if (si) { if (telefono) vistaConPaso.current = true; pone({ v: "hilos" }, telefono); }
    else if (telefono && vistaConPaso.current) window.history.back();
    else pone({}, false);
  }, [pone, telefono]);
  const veNoLeidos = useCallback((si: boolean) => {
    if (si) { if (telefono) vistaConPaso.current = true; pone({ v: "noleidos" }, telefono); }
    else if (telefono && vistaConPaso.current) window.history.back();
    else pone({}, false);
  }, [pone, telefono]);

  const veVista = useCallback((v: VistaDeEncontrar | null) => {
    if (v) { if (telefono) vistaConPaso.current = true; pone({ v }, telefono); }
    else if (telefono && vistaConPaso.current) window.history.back();
    else pone({}, false);
  }, [pone, telefono]);

  // ---- Los nombres ----
  const guardados = useMemo(() => {
    const m = new Map<string, string>();
    for (const h of estado.hileras.values()) for (const x of h.mensajes) if (x.autor_id) m.set(x.autor_id, x.autor_nombre);
    for (const h of estado.abiertos.values()) for (const x of h.respuestas) if (x.autor_id) m.set(x.autor_id, x.autor_nombre);
    return m;
  }, [estado.hileras, estado.abiertos]);
  const nombreDe = useCallback((id: string | null) => nombreDePersona(id, estado.personas, guardados, t), [estado.personas, guardados, t]);
  const nombreDeFila = useCallback((f: Pick<FilaDeResumen, "tipo" | "nombre" | "miembros">) => nombreDeConversacion(f, yo, estado.personas, guardados, t), [yo, estado.personas, guardados, t]);

  // ---- Ctrl+K, el título de la pestaña y los avisos cortos ----
  const todoLeido = useRef(chat.hace.todoLeido);
  useEffect(() => { todoLeido.current = chat.hace.todoLeido; });
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); setVentana((x) => (x === null ? "saltar" : x === "saltar" ? null : x)); }
      // Mayús+Esc: todo leído, desde cualquier parte de la pantalla.
      else if (e.key === "Escape" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); todoLeido.current(); }
    };
    window.addEventListener("keydown", tecla);
    ponSaltar(() => setVentana("saltar"));
    return () => { window.removeEventListener("keydown", tecla); ponSaltar(null); };
  }, [ponSaltar]);
  const titulo = tituloDeLaPestana(estado.filas);
  // La página vuelve a pintar su <title> cuando quiere (al cargar, sin ir más lejos) y se llevaba la cuenta: se repone.
  useEffect(() => {
    const pon = () => { if (document.title !== titulo) document.title = titulo; };
    pon();
    const o = new MutationObserver(pon);
    o.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => o.disconnect();
  }, [titulo]);
  useEffect(() => {
    if (!dicho) return;
    const id = setTimeout(() => setDicho(null), 4000);
    return () => clearTimeout(id);
  }, [dicho]);
  const avisa = useCallback((texto: string) => setDicho({ texto }), []);

  const entorno: Entorno = { chat, yo, soyAdmin: acceso.soy_admin, vistaAdmin: acceso.vista_admin, telefono, nombreDe, nombreDeFila, ve, veMensaje, abreHilo, cierraHilo, veHilos, veNoLeidos, veVista, abre: setVentana, avisa };
  const lee = (k: string) => () => borradores.current.get(k) ?? VACIO;
  const guarda = (k: string) => (b: Borrador) => {
    borradores.current.set(k, b);
    escrito.guardado.borrador(k, { texto: b.texto, elegidas: b.elegidas, registros: b.registros?.map((x) => x.registro) });
  };
  return (
    <ProveedorDelEntorno value={entorno}>
    <ProveedorDeRegistros>
    <ProveedorDeReportes>
      {estado.enVivo === "sin-conexion" && <p className="chat-franja" role="status">{t("No connection. New messages will appear when it comes back.", "Sin conexión. Los mensajes nuevos aparecerán cuando vuelva.")}</p>}
      <p className={"chat-franja chat-dicho" + (dicho ? "" : " vacia")} role="status">{dicho?.texto}</p>
      <TarjetaDeAvisosWeb donde="chat" />
      <div className="chat-dos">
        {(!telefono || (!abierta && !enHilos && !enNoLeidos && !enVista)) && <BarraLateral abierta={abierta} enHilos={enHilos} enNoLeidos={enNoLeidos} enVista={enVista} />}
        {abierta
          ? <Conversacion key={abierta} c={abierta} hilo={hilo} borrador={lee(abierta)} onBorrador={guarda(abierta)} borradorDelHilo={lee("h:" + hilo)} onBorradorDelHilo={guarda("h:" + hilo)}
              mensaje={mensaje} alLlegarAlMensaje={alLlegarAlMensaje} />
          : enHilos ? <VistaDeHilos />
          : enNoLeidos ? <VistaDeNoLeidos />
          : enVista === "guardados" ? <VistaDeGuardados />
          : enVista === "actividad" ? <VistaDeActividad />
          : !telefono && <main className="chat-centro"><p>{t("Choose a conversation from the list.", "Elige una conversación de la lista.")}</p><p className="chat-nota">{t("Or press Ctrl+K to go to a channel or person.", "O pulsa Ctrl+K para ir a un canal o persona.")}</p></main>}
      </div>
      {ventana === "saltar" && <SaltarA abierta={abierta} />}
      {ventana === "crear" && acceso.soy_admin && <CrearCanal />}
      {ventana === "mensaje" && <MensajeNuevo />}
      {ventana === "explorar" && <ExplorarCanales />}
      {ventana === "detalles" && abierta && <Detalles c={abierta} />}
      {ventana === "avisos" && <MisNotificaciones />}
      {ventana === "fijados" && abierta && <FijadosDeLaConversacion c={abierta} />}
      {ventana === "archivos" && abierta && <ArchivosDeLaConversacion c={abierta} />}
    </ProveedorDeReportes>
    </ProveedorDeRegistros>
    </ProveedorDelEntorno>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { NOMBRE_DEL_CHAT, RUTA_DEL_CHAT, RUTA_DE_AJUSTES, type Acceso, type FilaDeResumen } from "@/lib/chat/contrato";
import { nombreDeConversacion, nombreDePersona, tituloDeLaPestana } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { useAcceso } from "./admin/useAcceso";
import { PantallaDelAviso } from "./Aviso";
import { BarraLateral, Esqueleto } from "./BarraLateral";
import { ProveedorDelEntorno, useTelefono, type Entorno, type Ventana } from "./Comunes";
import { Conversacion } from "./Conversacion";
import type { Borrador } from "./CuadroDeEscribir";
import { CrearCanal, Detalles, ExplorarCanales, MensajeNuevo, SaltarA } from "./Dialogos";
import { useMarco } from "./MarcoDelChat";
import { useChat } from "./estado/useChat";

/** La puerta: pregunta UNA vez si puedo usar el chat. Mientras no, no se monta nada más ni se pide nada. */
export function ChatDeLaEmpresa() {
  const { t } = usePrefs();
  const acceso = useAcceso();
  const [aceptado, setAceptado] = useState(false);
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
  if (!acceso.aviso_aceptado && !aceptado) return <PantallaDelAviso alAceptar={() => setAceptado(true)} />;
  return <Chat yo={acceso.yo} acceso={acceso} />;
}

const VACIO: Borrador = { texto: "", elegidas: [] };

function Chat({ yo, acceso }: { yo: string; acceso: Acceso }) {
  const { t } = usePrefs();
  const q = useSearchParams();
  const abierta = q.get("c");
  const mensaje = q.get("m");
  const telefono = useTelefono();
  const chat = useChat(yo, abierta);
  const { estado } = chat;
  const [ventana, setVentana] = useState<Ventana | null>(null);
  const [dicho, setDicho] = useState<{ texto: string } | null>(null);
  const borradores = useRef(new Map<string, Borrador>());
  const { ponSaltar } = useMarco();

  // ---- La dirección manda: ?c= la conversación y ?m= un mensaje. Cambia sin recargar y conserva lo demás. ----
  const pone = useCallback((c: string | null, empuja: boolean) => {
    const p = new URLSearchParams(window.location.search);
    if (c) p.set("c", c); else p.delete("c");
    p.delete("m");
    const url = RUTA_DEL_CHAT + (p.toString() ? "?" + p.toString() : "");
    if (empuja) window.history.pushState(null, "", url); else window.history.replaceState(null, "", url);
  }, []);
  // En el teléfono, abrir desde la lista deja un paso atrás: el «atrás» del teléfono y el de la barra vuelven a la lista.
  const desdeLaLista = useRef(false);
  useEffect(() => { if (!abierta) desdeLaLista.current = false; }, [abierta]);
  const ve = useCallback((c: string | null) => {
    if (c) {
      const empuja = telefono && !new URLSearchParams(window.location.search).get("c");
      if (empuja) desdeLaLista.current = true;
      pone(c, empuja);
    } else if (telefono && desdeLaLista.current) window.history.back();
    else pone(null, false);
  }, [pone, telefono]);
  const alLlegarAlMensaje = useCallback(() => pone(abierta, false), [pone, abierta]);

  // ---- Los nombres ----
  const guardados = useMemo(() => {
    const m = new Map<string, string>();
    for (const h of estado.hileras.values()) for (const x of h.mensajes) if (x.autor_id) m.set(x.autor_id, x.autor_nombre);
    return m;
  }, [estado.hileras]);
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
  useEffect(() => { document.title = titulo; }, [titulo]);
  useEffect(() => {
    if (!dicho) return;
    const id = setTimeout(() => setDicho(null), 4000);
    return () => clearTimeout(id);
  }, [dicho]);
  const avisa = useCallback((texto: string) => setDicho({ texto }), []);

  const entorno: Entorno = { chat, yo, soyAdmin: acceso.soy_admin, vistaAdmin: acceso.vista_admin, telefono, nombreDe, nombreDeFila, ve, abre: setVentana, avisa };
  return (
    <ProveedorDelEntorno value={entorno}>
      {estado.enVivo === "sin-conexion" && <p className="chat-franja" role="status">{t("No connection. New messages will appear when it comes back.", "Sin conexión. Los mensajes nuevos saldrán cuando vuelva.")}</p>}
      <p className={"chat-franja chat-dicho" + (dicho ? "" : " vacia")} role="status">{dicho?.texto}</p>
      <div className="chat-dos">
        {(!telefono || !abierta) && <BarraLateral abierta={abierta} />}
        {abierta
          ? <Conversacion key={abierta} c={abierta} borrador={() => borradores.current.get(abierta) ?? VACIO} onBorrador={(b) => { borradores.current.set(abierta, b); }} mensaje={mensaje} alLlegarAlMensaje={alLlegarAlMensaje} />
          : !telefono && <main className="chat-centro"><p>{t("Choose a conversation from the list.", "Elige una conversación de la lista.")}</p><p className="chat-nota">{t("Or press Ctrl+K to go to a channel or person.", "O pulsa Ctrl+K para ir a un canal o persona.")}</p></main>}
      </div>
      {ventana === "saltar" && <SaltarA />}
      {ventana === "crear" && acceso.soy_admin && <CrearCanal />}
      {ventana === "mensaje" && <MensajeNuevo />}
      {ventana === "explorar" && <ExplorarCanales />}
      {ventana === "detalles" && abierta && <Detalles c={abierta} />}
    </ProveedorDelEntorno>
  );
}

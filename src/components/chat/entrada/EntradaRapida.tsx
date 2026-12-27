"use client";

import "./entrada.css";
import { useMemo } from "react";
import Link from "next/link";
import { usePrefs } from "@/lib/prefs";
import { NOMBRE_DEL_CHAT, RUTA_DEL_CHAT, urlDeConversacion } from "@/lib/chat/contrato";
import { contadorDeFila, nombreDeConversacion, recientesDelChat } from "@/lib/chat/entrada";
import type { Entrada } from "./useEntradaDelChat";

function Panel({ titulo = NOMBRE_DEL_CHAT, onCerrar, children }: { titulo?: string; onCerrar: () => void; children: React.ReactNode }) {
  const { t } = usePrefs();
  return (
    <div className="chat-entrada-panel no-print" role="dialog" aria-label={titulo} data-chat="abierta">
      <div className="chat-entrada-cabeza">
        <strong>{titulo}</strong>
        <button type="button" className="btn-cerrar-panel chat-entrada-cerrar" aria-label={t("Close", "Cerrar")} title={t("Close", "Cerrar")} onClick={onCerrar}>✕</button>
      </div>
      {children}
    </div>
  );
}

/** Las conversaciones recientes del chat nuevo, con lo que falta por leer. Tocar una la abre en su pantalla. */
export function EntradaRapida({ entrada, onCerrar }: { entrada: Entrada; onCerrar: () => void }) {
  const { t, lang } = usePrefs();
  const nombres = useMemo(() => entrada.personas && new Map(entrada.personas.map((p) => [p.id, p.full_name])), [entrada.personas]);
  const filas = recientesDelChat(entrada.filas ?? []);
  const cuando = (iso: string) => {
    const d = new Date(iso), local = lang === "es" ? "es-MX" : "en-US";
    return d.toDateString() === new Date().toDateString()
      ? d.toLocaleTimeString(local, { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString(local, { month: "short", day: "numeric" });
  };
  return (
    <Panel onCerrar={onCerrar}>
      <div className="chat-entrada-lista">
        {entrada.fallo && (
          <p className="chat-entrada-nota" role="alert">
            {t("The conversations couldn't be loaded.", "No se pudieron cargar las conversaciones.")}{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={entrada.refresca}>{t("Try again", "Reintentar")}</button>
          </p>
        )}
        {!entrada.fallo && entrada.filas === null && <p className="chat-entrada-nota">{t("Loading…", "Cargando…")}</p>}
        {!entrada.fallo && entrada.filas !== null && filas.length === 0 && <p className="chat-entrada-nota">{t("No conversations yet.", "Todavía no hay conversaciones.")}</p>}
        {filas.map((f) => {
          const n = contadorDeFila(f);
          return (
            <Link key={f.conversacion_id} href={urlDeConversacion(f.conversacion_id)} className={"chat-entrada-fila" + (f.sin_leer > 0 && !f.silenciado ? " con-nuevo" : "")} onClick={onCerrar}>
              <span className="chat-entrada-nombre">{nombreDeConversacion(f, entrada.yo, nombres, t)}</span>
              <span className="chat-entrada-hora">{cuando(f.ultimo_en!)}</span>
              {n > 0 && <span className="chat-badge chat-badge-fila">{n > 99 ? "99+" : n}</span>}
            </Link>
          );
        })}
      </div>
      <div className="chat-entrada-pie">
        <Link href={RUTA_DEL_CHAT} className="btn btn-primary" onClick={onCerrar}>{t(`Open ${NOMBRE_DEL_CHAT}`, `Abrir ${NOMBRE_DEL_CHAT}`)}</Link>
      </div>
    </Panel>
  );
}

/**
 * El chat cerrado en esta sesión: una línea, en vez de un botón que no hace nada. `dentroDeOtra`: consta que es por «Cambiar
 * usuario», y se dice así; sin nombrar el chat nuevo, que puede no estar encendido.
 */
export function ChatCerrado({ onCerrar, dentroDeOtra = false }: { onCerrar: () => void; dentroDeOtra?: boolean }) {
  const { t } = usePrefs();
  return (
    <Panel titulo={dentroDeOtra ? t("Chat", "Chat") : undefined} onCerrar={onCerrar}>
      <p className="chat-entrada-nota">
        {dentroDeOtra
          ? t("Chat is closed while you're inside another person's account.", "El chat está cerrado mientras estás dentro de la cuenta de otra persona.")
          : t(`${NOMBRE_DEL_CHAT} is not available in this session`, `${NOMBRE_DEL_CHAT} no está disponible en esta sesión`)}
      </p>
    </Panel>
  );
}

/** No se pudo saber qué chat toca: ni un mensaje, solo la línea y volver a preguntar. */
export function ChatSinComprobar({ onReintentar, preguntando, onCerrar }: { onReintentar: () => void; preguntando: boolean; onCerrar: () => void }) {
  const { t } = usePrefs();
  return (
    <Panel onCerrar={onCerrar}>
      <p className="chat-entrada-nota" role="alert">
        {t("We couldn't check the chat. Try again.", "No se pudo comprobar el chat. Reintenta.")}{" "}
        <button type="button" className="btn btn-ghost btn-sm" disabled={preguntando} onClick={onReintentar}>{t("Try again", "Reintentar")}</button>
      </p>
    </Panel>
  );
}

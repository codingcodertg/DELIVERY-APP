"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Adjunto, FuenteDelChat } from "@/lib/chat/contrato";
import { usePrefs } from "@/lib/prefs";
import { Icono } from "../Comunes";
import { bytesDe } from "./bytes";
import { useDescarga, useFoto } from "./useBytes";

/**
 * Las fotos de un mensaje a pantalla completa: flechas, Esc y descargar. Cuelga del marco del chat (ahí están sus colores), no
 * del mensaje; pero React le sigue pasando al mensaje lo que ocurre aquí, y por eso se corta en la raíz: si no, dejar el dedo
 * sobre la foto abriría las acciones del mensaje, y Esc cerraría también el hilo.
 */
export function VisorDeFotos({ fotos, inicio, fuente, onCerrar }: { fotos: readonly Adjunto[]; inicio: string; fuente: FuenteDelChat; onCerrar: () => void }) {
  const { t } = usePrefs();
  const [cual, setCual] = useState(inicio);
  const [rota, setRota] = useState<string | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  const i = Math.max(0, fotos.findIndex((a) => a.id === cual));
  const a = fotos[i];
  const { estado, url, reintenta } = useFoto(fuente, a, true);
  const descarga = useDescarga();
  const varias = fotos.length > 1;
  const pasa = (n: number) => { if (varias) setCual(fotos[(i + n + fotos.length) % fotos.length].id); };

  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null;
    caja.current?.querySelector<HTMLElement>("[data-foco]")?.focus();
    return () => { if (antes?.isConnected) antes.focus(); };
  }, []);

  const tecla = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); onCerrar(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); pasa(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); pasa(1); }
    else if (e.key === "Tab") {   // el foco no sale de aquí
      const todos = [...(caja.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [])];
      if (!todos.length) return;
      e.preventDefault();
      const n = todos.indexOf(document.activeElement as HTMLElement);
      todos[(n + (e.shiftKey ? -1 : 1) + todos.length) % todos.length].focus();
    }
  };
  const corta = (e: React.SyntheticEvent) => e.stopPropagation();
  const cierraFuera = (e: React.MouseEvent) => { if (e.target === e.currentTarget) onCerrar(); };
  const noSeVe = rota === a.ruta;
  // «aria-disabled» y no «disabled»: un botón que se apaga con el foco puesto lo suelta, y Esc dejaría de llegar aquí.
  const sinDescarga = estado === "ido" || descarga.estado === "bajando";

  return createPortal(
    <div ref={caja} className="overlay chat-visor" role="dialog" aria-modal="true" aria-label={t("Photo", "Foto")} tabIndex={-1} onKeyDown={tecla}
      onPointerDown={corta} onPointerMove={corta} onPointerUp={corta} onClick={corta}>
      <div className="chat-visor-barra">
        <p><strong title={a.nombre}>{a.nombre}</strong>{varias && <small aria-live="polite">{t(`${i + 1} of ${fotos.length}`, `${i + 1} de ${fotos.length}`)}</small>}</p>
        <button type="button" className="chat-icono" aria-disabled={sinDescarga} aria-label={t("Download", "Descargar")} title={t("Download", "Descargar")} onClick={() => { if (!sinDescarga) void descarga.baja(a, () => bytesDe(fuente, a.ruta)); }}><Icono de="abajo" /></button>
        <button type="button" className="chat-icono" data-foco aria-label={t("Close", "Cerrar")} title={t("Close", "Cerrar") + " (Esc)"} onClick={onCerrar}><Icono de="cerrar" /></button>
      </div>
      <div className="chat-visor-foto" onClick={cierraFuera}>
        {url && !noSeVe && (
          // eslint-disable-next-line @next/next/no-img-element -- un blob bajado con la sesión
          <img key={url} src={url} alt={a.nombre} draggable={false} onError={() => setRota(a.ruta)} />
        )}
        {estado === "cargando" && <p role="status">{t("Loading…", "Cargando…")}</p>}
        {estado === "ido" && <p role="status">{t("No longer available", "Ya no está disponible")}</p>}
        {noSeVe && <p role="status">{t("This photo can't be shown here. You can download it.", "Esta foto no se puede ver aquí. Puedes descargarla.")}</p>}
        {estado === "fallo" && <p role="alert">{t("Couldn't load", "No se pudo cargar")} · <button type="button" className="chat-visor-enlace" onClick={() => { caja.current?.focus(); reintenta(); }}>{t("Try again", "Reintentar")}</button></p>}
      </div>
      {descarga.estado === "fallo" && <p className="chat-visor-aviso" role="alert">{t("Couldn't download. Try again.", "No se pudo descargar. Inténtalo otra vez.")}</p>}
      {varias && (
        <>
          <button type="button" className="chat-icono chat-visor-paso" aria-label={t("Previous", "Anterior")} title={t("Previous", "Anterior")} onClick={() => pasa(-1)}><Icono de="atras" tam={26} /></button>
          <button type="button" className="chat-icono chat-visor-paso sig" aria-label={t("Next", "Siguiente")} title={t("Next", "Siguiente")} onClick={() => pasa(1)}><Icono de="atras" tam={26} /></button>
        </>
      )}
    </div>,
    document.querySelector(".chat-marco") ?? document.body,
  );
}

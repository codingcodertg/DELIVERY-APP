"use client";

import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

/**
 * Pedir un texto en una ventana de la app. La app de Windows (Electron) no tiene `window.prompt`: el botón no hacía nada.
 * Sin proveedor, para que sirva igual en todas las apps. Devuelve el texto, o null si se cancela (como `prompt`).
 */
type Opciones = {
  titulo: string;
  es: boolean;
  inicial?: string;
  /** Varias líneas (un motivo, una nota). */
  largo?: boolean;
  /** No deja aceptar vacío. */
  obligatorio?: boolean;
  aceptar?: string;
  /** Solo enseñar el texto para copiarlo a mano. */
  soloCopiar?: boolean;
};

function Ventana({ o, fin }: { o: Opciones; fin: (v: string | null) => void }) {
  const [v, setV] = useState(o.inicial ?? "");
  const caja = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => { caja.current?.focus(); caja.current?.select(); }, []);
  const vacio = !!o.obligatorio && !v.trim();
  const acepta = () => { if (!vacio) fin(o.soloCopiar ? null : v); };
  const comun = {
    ref: caja, value: v, readOnly: o.soloCopiar, "aria-label": o.titulo, "data-pide-texto": true,
    onChange: (e: { target: { value: string } }) => setV(e.target.value),
    style: { width: "100%", boxSizing: "border-box" as const, padding: "9px 11px", borderRadius: 8, border: "1px solid var(--line)", background: "var(--card)", color: "var(--text)", font: "inherit" },
  };
  return (
    <div className="overlay" style={{ zIndex: 10000 }} onClick={(e) => e.target === e.currentTarget && fin(null)}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); fin(null); } }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={o.titulo} style={{ maxWidth: 440, padding: 22, color: "var(--text)" }}>
        <p style={{ whiteSpace: "pre-wrap", margin: "0 0 10px", fontWeight: 600 }}>{o.titulo}</p>
        {o.largo ? <textarea rows={3} {...comun} /> : <input type="text" {...comun} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); acepta(); } }} />}
        <div className="modal-actions">
          {!o.soloCopiar && <button type="button" className="btn btn-ghost" onClick={() => fin(null)}>{o.es ? "Cancelar" : "Cancel"}</button>}
          <button type="button" className="btn btn-primary" disabled={vacio} onClick={acepta}>{o.aceptar ?? (o.soloCopiar ? (o.es ? "Cerrar" : "Close") : (o.es ? "Aceptar" : "OK"))}</button>
        </div>
      </div>
    </div>
  );
}

export function pideTexto(o: Opciones): Promise<string | null> {
  return new Promise((resuelve) => {
    const antes = document.activeElement as HTMLElement | null;
    const caja = document.body.appendChild(document.createElement("div"));
    const raiz = createRoot(caja);
    let hecho = false;
    raiz.render(<Ventana o={o} fin={(v) => {
      if (hecho) return;
      hecho = true;
      setTimeout(() => { raiz.unmount(); caja.remove(); antes?.focus?.(); }, 0);
      resuelve(v);
    }} />);
  });
}

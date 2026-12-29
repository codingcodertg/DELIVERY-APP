"use client";

import { useState } from "react";

type T = (en: string, es: string) => string;

/**
 * Renombrar una ruta temporal («chofer temp») dentro de la página. Era un `window.prompt`, que la app de Windows (Electron)
 * no tiene: el lápiz no hacía nada (2026-12-29). Mismo overlay + modal que los demás diálogos del Gestor: Enter guarda,
 * Escape cancela. Lo que no se puede guardar se dice aquí dentro, sin perder lo escrito.
 */
export function RenombrarRutaTemporal({ nombre, guarda, onCerrar, t }: {
  nombre: string;
  /** Guarda el nombre nuevo. Devuelve el motivo si no se pudo, o `null` si quedó. */
  guarda: (nuevo: string) => Promise<string | null>;
  onCerrar: () => void;
  t: T;
}) {
  const [escrito, setEscrito] = useState(nombre);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const cierra = () => { if (!ocupado) onCerrar(); };
  const envia = async () => {
    if (ocupado) return;
    const nuevo = escrito.trim();
    if (!nuevo) return;
    if (nuevo === nombre) { onCerrar(); return; }
    setOcupado(true); setError(null);
    let motivo: string | null;
    try { motivo = await guarda(nuevo); } catch { motivo = t("Could not save the name. Try again.", "No se pudo guardar el nombre. Intente de nuevo."); }
    setOcupado(false);
    if (motivo) setError(motivo); else onCerrar();
  };
  return (
    <div className="overlay" data-dialogo-renombrar-ruta onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) cierra(); }}>
      <form className="modal" role="dialog" aria-modal="true" aria-label={t("Rename temp driver", "Renombrar chofer temp")} style={{ maxWidth: 420 }}
        onSubmit={(e) => { e.preventDefault(); void envia(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cierra(); } }}>
        <h3 style={{ marginTop: 0 }}>{t("Rename temp driver", "Renombrar chofer temp")}</h3>
        <div className="field">
          <label htmlFor="nombre-de-ruta-temporal">{t("Name", "Nombre")}</label>
          <input id="nombre-de-ruta-temporal" data-nombre-de-ruta-temporal autoFocus autoComplete="off" maxLength={80} value={escrito} readOnly={ocupado}
            aria-invalid={!!error} aria-describedby={error ? "error-de-ruta-temporal" : undefined}
            onFocus={(e) => e.currentTarget.select()} onChange={(e) => { setEscrito(e.target.value); setError(null); }} style={{ minHeight: 44, fontSize: 16 }} />
          {error && <div className="hint" id="error-de-ruta-temporal" data-error-de-ruta-temporal role="alert" style={{ color: "var(--red)" }}>{error}</div>}
        </div>
        <div className="hint">{t("Its orders on every date move to the new name.", "Sus órdenes de todas las fechas pasan al nombre nuevo.")}</div>
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          <button type="button" className="btn" style={{ minHeight: 44 }} disabled={ocupado} onClick={cierra}>{t("Cancel", "Cancelar")}</button>
          <button type="submit" className="btn btn-primary" data-guardar-ruta-temporal style={{ flex: 1, minHeight: 44, justifyContent: "center" }} disabled={ocupado || !escrito.trim()}>
            {ocupado ? t("Saving…", "Guardando…") : t("Save", "Guardar")}
          </button>
        </div>
      </form>
    </div>
  );
}

"use client";

import { useEffect } from "react";
import { tipoDeVisor, urlDeDescarga } from "@/lib/visor-de-archivos";

// Abre un archivo (PDF, imagen u otro) encima de la ficha, sin salir de la app
// (regla «Abrir en tarjeta»). Casi pantalla completa en escritorio; pantalla completa en el teléfono.

export interface ArchivoEnVisor { url: string; nombre: string }

export function VisorDeArchivo({ archivo, onClose, t }: {
  archivo: ArchivoEnVisor;
  onClose: () => void;
  t: (en: string, es: string) => string;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const boton: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 4, padding: "6px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,.35)", background: "rgba(255,255,255,.08)", color: "#fff", fontSize: 13, fontWeight: 600, textDecoration: "none", cursor: "pointer" };
  const tipo = tipoDeVisor(archivo.nombre);
  const descarga = urlDeDescarga(archivo.url, archivo.nombre);

  return (
    <div role="dialog" aria-modal="true" aria-label={archivo.nombre} data-visor-de-archivo={tipo}
      onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(15,23,42,.72)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div onClick={(e) => e.stopPropagation()} className="visor-archivo-caja"
        style={{ background: "#fff", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 20px 60px rgba(0,0,0,.4)" }}>
        <style>{`.visor-archivo-caja{width:min(1200px,94vw);height:92vh;border-radius:14px}
@media (max-width:640px){.visor-archivo-caja{width:100vw;height:100dvh;border-radius:0}}`}</style>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 14px", borderBottom: "1px solid #e2e8f0", background: "#0f172a", color: "#fff" }}>
          <span style={{ flex: 1, minWidth: 0, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={archivo.nombre}>📎 {archivo.nombre}</span>
          <a style={boton} href={descarga} download={archivo.nombre} target="_blank" rel="noopener noreferrer" data-accion="descargar">⬇ {t("Download", "Descargar")}</a>
          <button type="button" style={boton} onClick={onClose} aria-label={t("Close", "Cerrar")} data-accion="cerrar">✕</button>
        </div>
        <div style={{ flex: 1, minHeight: 0, background: "#f1f5f9", display: "flex", alignItems: "center", justifyContent: "center" }}>
          {tipo === "pdf" ? (
            <iframe src={archivo.url} title={archivo.nombre} style={{ width: "100%", height: "100%", border: 0, background: "#fff" }} />
          ) : tipo === "imagen" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={archivo.url} alt={archivo.nombre} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
          ) : (
            <div style={{ textAlign: "center", padding: 24, color: "#334155" }}>
              <p style={{ marginBottom: 12 }}>{t("This file type can't be previewed here. Download it to open it.", "Este tipo de archivo no se puede ver aquí. Descárgalo para abrirlo.")}</p>
              <a className="btn btn-primary" href={descarga} download={archivo.nombre} target="_blank" rel="noopener noreferrer">⬇ {t("Download", "Descargar")}</a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { REFIRMA_CADA_MS, tipoDeVisor, urlDeDescarga } from "@/lib/visor-de-archivos";

// Abre un archivo (PDF, imagen u otro) encima de la ficha, sin salir de la app
// (regla «Abrir en tarjeta»). Casi pantalla completa en escritorio; pantalla completa en el teléfono.
// Colores con los tokens del módulo (var(--x, respaldo)), como pide el guardián de colores a pelo.

/** `refirmar`: un enlace nuevo para el mismo archivo (los firmados duran poco); null si no se pudo. */
export interface ArchivoEnVisor { url: string; nombre: string; refirmar?: () => Promise<string | null> }

const CSS = `.visor-archivo{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center}
.visor-archivo-caja{width:min(1200px,94vw);height:92vh;border-radius:14px;display:flex;flex-direction:column;overflow:hidden}
.visor-archivo-barra{display:flex;align-items:center;gap:8px;padding:10px 14px}
.visor-archivo-boton{display:inline-flex;align-items:center;gap:4px;padding:6px 12px;border-radius:8px;font-size:13px;font-weight:600;text-decoration:none;cursor:pointer}
@media (max-width:640px){.visor-archivo-caja{width:100vw;height:100dvh;border-radius:0}}`;

const SOBRE_MARINO = "var(--on-brand, #fff)";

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

  // El enlace de «Descargar» se mantiene vigente mientras el visor está abierto, y al volver a la ventana (los timers se
  // paran con el equipo dormido). Solo ese: lo que ya se ve no se recarga (el PDF perdería la página).
  const [fresco, setFresco] = useState<{ de: ArchivoEnVisor; url: string } | null>(null);
  useEffect(() => {
    const { refirmar } = archivo;
    if (!refirmar) return;
    let vivo = true;
    const firma = () => { void refirmar().then((url) => { if (vivo && url) setFresco({ de: archivo, url }); }).catch(() => undefined); };
    const alVolver = () => { if (document.visibilityState === "visible") firma(); };
    const id = setInterval(firma, REFIRMA_CADA_MS);
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener("focus", alVolver);
    return () => { vivo = false; clearInterval(id); document.removeEventListener("visibilitychange", alVolver); window.removeEventListener("focus", alVolver); };
  }, [archivo]);

  const tipo = tipoDeVisor(archivo.nombre);
  const descarga = urlDeDescarga(fresco?.de === archivo ? fresco.url : archivo.url, archivo.nombre);
  const boton: CSSProperties = { border: "1px solid var(--visor-borde, rgba(255,255,255,.4))", background: "var(--visor-boton, rgba(255,255,255,.1))", color: SOBRE_MARINO };

  return (
    <div role="dialog" aria-modal="true" aria-label={archivo.nombre} data-visor-de-archivo={tipo}
      onClick={onClose} className="visor-archivo" style={{ background: "var(--visor-velo, rgba(15,23,42,.72))" }}>
      <style>{CSS}</style>
      <div onClick={(e) => e.stopPropagation()} className="visor-archivo-caja" style={{ background: "var(--card, #fff)", boxShadow: "var(--visor-sombra, 0 20px 60px rgba(0,0,0,.4))" }}>
        <div className="visor-archivo-barra" style={{ background: "var(--brand-surface, #0f172a)", color: SOBRE_MARINO }}>
          <span style={{ flex: 1, minWidth: 0, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={archivo.nombre}>📎 {archivo.nombre}</span>
          <a className="visor-archivo-boton" style={boton} href={descarga} download={archivo.nombre} target="_blank" rel="noopener noreferrer" data-accion="descargar">⬇ {t("Download", "Descargar")}</a>
          <button type="button" className="visor-archivo-boton" style={boton} onClick={onClose} aria-label={t("Close", "Cerrar")} data-accion="cerrar">✕</button>
        </div>
        <div style={{ flex: 1, minHeight: 0, background: "var(--bg, #f1f5f9)", display: "flex", alignItems: "center", justifyContent: "center" }}>
          {tipo === "pdf" ? (
            <iframe src={`${archivo.url}#navpanes=0&view=FitH`} title={archivo.nombre} style={{ width: "100%", height: "100%", border: 0, background: "var(--card, #fff)" }} />
          ) : tipo === "imagen" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={archivo.url} alt={archivo.nombre} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
          ) : (
            <div style={{ textAlign: "center", padding: 24, color: "var(--ink, #334155)" }}>
              <p style={{ marginBottom: 12 }}>{t("This file type can't be previewed here. Download it to open it.", "Este tipo de archivo no se puede ver aquí. Descárgalo para abrirlo.")}</p>
              <a className="btn btn-primary" href={descarga} download={archivo.nombre} target="_blank" rel="noopener noreferrer">⬇ {t("Download", "Descargar")}</a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { usePrefs } from "@/lib/prefs";

export const FOTO_MATERIALES_REGADERA = "/estimator/materiales-regadera.jpg";

/**
 * Foto de referencia «Shower Materials / Materiales para ducha» (corte con las 14 capas numeradas).
 * `grande`: a todo lo ancho; `mini`: miniatura. Las dos abren la foto en grande en una tarjeta encima.
 * `resaltado`: número de capa (1–14) que se marca encima de la foto, p. ej. al pasar sobre la lista de capas.
 */
export default function FotoMaterialesRegadera({ tamano = "grande", resaltado = null, etiquetaResaltado }: {
  tamano?: "grande" | "mini";
  resaltado?: number | null;
  etiquetaResaltado?: string;
}) {
  const { t } = usePrefs();
  const [abierta, setAbierta] = useState(false);
  const alt = t("Shower materials cutaway: the 14 numbered layers, from the shower pan liner to the silicone sealant",
    "Corte de materiales para ducha: las 14 capas numeradas, del liner de la base al sellador de silicón");

  useEffect(() => {
    if (!abierta) return;
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") setAbierta(false); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [abierta]);

  return (
    <>
      <button type="button" className={"foto-reg foto-reg-" + tamano} data-foto-regadera={tamano}
        onClick={() => setAbierta(true)} title={t("Open large", "Abrir en grande")}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={FOTO_MATERIALES_REGADERA} alt={alt} width={1536} height={1024} loading="lazy" />
        {resaltado != null && (
          <span className="foto-reg-chip" aria-live="polite">{resaltado}{etiquetaResaltado ? " · " + etiquetaResaltado : ""}</span>
        )}
        {tamano === "mini" && <span className="foto-reg-lupa">🔍 {t("Shower materials", "Materiales para ducha")}</span>}
      </button>
      {abierta && (
        <div className="foto-reg-fondo" role="dialog" aria-modal="true" aria-label={t("Shower materials", "Materiales para ducha")}
          onClick={() => setAbierta(false)}>
          <div className="foto-reg-tarjeta card" onClick={(e) => e.stopPropagation()}>
            <div className="foto-reg-cab">
              <b>{t("Shower materials", "Materiales para ducha")}</b>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAbierta(false)} autoFocus>
                ✕ {t("Close", "Cerrar")}
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={FOTO_MATERIALES_REGADERA} alt={alt} width={1536} height={1024} />
          </div>
        </div>
      )}
    </>
  );
}

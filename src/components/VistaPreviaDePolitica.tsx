"use client";

import { useState } from "react";
import { imprimeDocumento } from "@/lib/slip";
import { htmlDePoliticaDeEntrega, type DatosDePolitica, type IdiomaDePolitica } from "@/lib/politica-entrega";

/**
 * La vista previa de la «Política de entrega» (Roberto, ayuda 2026-12-03): el idioma se elige AQUÍ, viendo la hoja, y no
 * en la cabecera del formulario. Arranca en el idioma que se le pase (el de la app, o el del cliente si se sabe).
 */
export function VistaPreviaDePolitica({ idiomaInicial, datos, onCerrar, t }: {
  idiomaInicial: IdiomaDePolitica;
  datos: DatosDePolitica;
  onCerrar: () => void;
  t: (en: string, es: string) => string;
}) {
  const [idioma, setIdioma] = useState<IdiomaDePolitica>(idiomaInicial);
  return (
    <div data-vista-previa-politica role="dialog" aria-modal="true" aria-label={t("Delivery policy preview", "Vista previa de la política de entrega")}
      onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onCerrar(); }}
      style={{ position: "fixed", inset: 0, zIndex: 2000, background: "rgba(15,23,42,.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div className="card" style={{ margin: 0, width: "min(860px, 100%)", height: "min(92vh, 1000px)", display: "flex", flexDirection: "column", gap: 8, padding: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <b style={{ flex: 1, minWidth: 0 }}>🖨 {t("Delivery policy", "Política de entrega")}</b>
          <span className="hint" style={{ margin: 0 }}>{t("Language", "Idioma")}</span>
          {(["es", "en"] as const).map((i) => (
            <button key={i} type="button" data-idioma-politica={i} aria-pressed={idioma === i}
              className={"btn btn-sm " + (idioma === i ? "btn-primary" : "btn-ghost")} onClick={() => setIdioma(i)}>
              {i === "es" ? "Español" : "English"}
            </button>
          ))}
          <button type="button" className="btn btn-primary btn-sm" data-imprimir-politica
            onClick={() => imprimeDocumento(htmlDePoliticaDeEntrega(idioma, datos))}>🖨 {t("Print", "Imprimir")}</button>
          <button type="button" className="btn btn-sm" aria-label={t("Close", "Cerrar")} onClick={onCerrar}>✕</button>
        </div>
        <iframe title={t("Delivery policy", "Política de entrega")} srcDoc={htmlDePoliticaDeEntrega(idioma, datos, false)}
          style={{ flex: 1, width: "100%", border: "1px solid var(--line)", borderRadius: 6, background: "#fff" }} />
      </div>
    </div>
  );
}

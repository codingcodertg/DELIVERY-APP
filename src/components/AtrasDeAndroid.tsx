"use client";

import { useEffect, useRef, useState } from "react";
import { installedApkVersion } from "@/lib/app-update";
import { Z_PANEL_DE_AYUDA } from "@/lib/ayuda-flotante";
import { instalaAtras, type Pregunta } from "@/lib/atras-android/pagina";
import { PRIMERA_CON_ATRAS } from "@/lib/atras-android/regla";
import { usePrefs } from "@/lib/prefs";

/**
 * El botón «Atrás» de Android (APK 20): contesta a la cáscara y pregunta antes de tirar algo escrito. Va en el layout raíz:
 * vale en todo el hub. En un navegador, o en una APK anterior, no instala nada.
 */
export function AtrasDeAndroid() {
  const { lang } = usePrefs();
  const [pregunta, setPregunta] = useState<Pregunta | null>(null);
  const idioma = useRef(lang);
  useEffect(() => { idioma.current = lang; }, [lang]);
  useEffect(() => {
    if ((installedApkVersion(navigator.userAgent) ?? 0) < PRIMERA_CON_ATRAS) return;
    return instalaAtras({ idioma: () => idioma.current, pregunta: setPregunta });
  }, []);

  return <PreguntaAntesDeSalir pregunta={pregunta} onCerrar={() => setPregunta(null)} />;
}

/** «¿Salir sin guardar?». La usan «Atrás» y el toque en un aviso (`AbreDesdeAviso`). */
export function PreguntaAntesDeSalir({ pregunta, onCerrar: sigue }: { pregunta: Pregunta | null; onCerrar: () => void }) {
  const { t } = usePrefs();
  if (!pregunta) return null;
  return (
    // Por encima del panel de Ayuda y de la cámara de varias fotos (10050), que también pueden tener algo a medias. En el teléfono las ventanas ocupan toda la
    // pantalla; esta no, para que se vea detrás lo que se va a perder.
    <div className="overlay" style={{ zIndex: Z_PANEL_DE_AYUDA + 60, alignItems: "center", padding: 16 }} data-atras-pregunta={pregunta.de} onClick={(e) => { if (e.target === e.currentTarget) sigue(); }}>
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="atras-pregunta-titulo" style={{ maxWidth: 420, minHeight: 0, height: "auto", borderRadius: 14, paddingBottom: 16 }}>
        <h3 id="atras-pregunta-titulo" style={{ marginTop: 0 }}>
          {pregunta.de === "capa" ? t("Close without saving?", "¿Cerrar sin guardar?") : t("Leave without saving?", "¿Salir sin guardar?")}
        </h3>
        <p style={{ margin: 0 }}>{t("Anything you haven't saved here will be lost.", "Se perderá lo que no hayas guardado aquí.")}</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" data-atras-cierra autoFocus onClick={sigue}>{t("Keep editing", "Seguir editando")}</button>
          <button type="button" className="btn btn-danger" data-atras-descarta onClick={() => { sigue(); pregunta.siSale(); }}>{t("Discard", "Descartar")}</button>
        </div>
      </div>
    </div>
  );
}

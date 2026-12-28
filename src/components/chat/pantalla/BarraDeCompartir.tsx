"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { RUTAS_CON_MARCA } from "@/lib/pantallas-protegidas";
import { usePrefs } from "@/lib/prefs";
import { motorActual, usePantalla } from "./registro";
import "./pantalla.css";

declare global {
  interface Window {
    /** Lo lee la app de Windows (desktop/main.js) para su aviso flotante: existe solo mientras esta página comparte. */
    __ifloorPantalla?: { titulo: string; miran: string; boton: string };
  }
}
/** La app de Windows pide parar con este evento (el botón de su aviso flotante). */
const DEJA = "rtg:dejar-pantalla";

/**
 * «Estás compartiendo tu pantalla», en todas las apps del hub mientras dure. Va en el layout raíz: quien comparte casi nunca se
 * queda en el chat. `data-unsaved`: una versión nueva no recarga la página en mitad de esto (`safeToReload`).
 */
export function BarraDeCompartir() {
  const { t } = usePrefs();
  const ruta = usePathname();
  const { presento, pare } = usePantalla();
  const titulo = presento ? t(`You are sharing your screen in ${presento.donde}`, `Estás compartiendo tu pantalla en ${presento.donde}`) : "";
  const quienes = [...new Set(presento?.miran.map((x) => x.nombre) ?? [])].join(", ");
  const miran = !presento ? "" : quienes ? t(`Watching: ${quienes}`, `Miran: ${quienes}`) : t("Nobody is watching yet", "Todavía no mira nadie");
  const boton = t("Stop sharing", "Dejar de compartir");
  useEffect(() => {
    if (!titulo) return;
    window.__ifloorPantalla = { titulo, miran, boton };
    return () => { delete window.__ifloorPantalla; };
  }, [titulo, miran, boton]);
  useEffect(() => {
    if (!titulo) return;
    const deja = () => motorActual()?.para();
    window.addEventListener(DEJA, deja);
    return () => window.removeEventListener(DEJA, deja);
  }, [titulo]);
  useEffect(() => {
    if (!pare) return;
    const id = setTimeout(() => motorActual()?.olvidaPorQuePare(), 8000);
    return () => clearTimeout(id);
  }, [pare]);

  if (!presento) {
    if (!pare) return null;
    const texto = {
      yo: "", navegador: t("You stopped sharing your screen.", "Dejaste de compartir tu pantalla."),
      "otro-empezo": t("Someone else was already sharing there, so yours stopped.", "Otra persona ya estaba compartiendo ahí, así que la tuya se detuvo."),
      "sin-permiso": t("Your screen is no longer shared: you can't share in that conversation anymore.", "Tu pantalla ya no se comparte: ya no puedes compartir en esa conversación."),
    }[pare];
    return <div className="pantalla-barra no-print" role="status"><p>{texto}</p></div>;
  }
  const delicada = RUTAS_CON_MARCA.some((r) => ruta === r || ruta?.startsWith(r + "/"));
  return (
    <div className="pantalla-barra compartiendo no-print" role="region" aria-label={titulo} data-unsaved>
      <span className="pantalla-punto" aria-hidden />
      <p><strong>{titulo}</strong> <span aria-live="polite">{miran}</span>{delicada && <em>{t("This screen has private data.", "Esta pantalla tiene datos privados.")}</em>}</p>
      <button type="button" onClick={() => motorActual()?.para()}>{boton}</button>
    </div>
  );
}
